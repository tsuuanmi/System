/** Every test runs real git on a repository it creates in a temporary directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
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

test('a capture is one commit on the base holding the working tree: edits, new files and the Worker\'s own commits, and of ignored files those that it committed or staged', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'tracked.txt'), 'two\n')
  for (const name of ['committed.log', 'staged.log', 'debug.log']) writeFileSync(join(work, name), 'ignored\n')
  await git(work, ['add', '--force', 'committed.log'])
  await git(work, ['commit', '--quiet', '-am', "the Worker's own commit"])
  // One is then in the Worker's commit alone, the other in its index alone.
  await git(work, ['rm', '--quiet', '--cached', 'committed.log'])
  await git(work, ['add', '--force', 'staged.log'])
  writeFileSync(join(work, 'new.txt'), 'new\n')

  const captured = await captureTree(repo, work, base, 'system: capture')

  assert.equal(captured.parent, base)
  assert.notEqual(captured.commit, base)
  assert.equal((await git(repo, ['rev-list', '--parents', '-n', '1', captured.commit])).trim(), `${captured.commit} ${base}`, 'one commit, directly on the base')
  assert.deepEqual(await files(repo, captured.commit), ['.gitignore', 'committed.log', 'new.txt', 'staged.log', 'tracked.txt'])
  assert.equal(await git(repo, ['show', `${captured.commit}:tracked.txt`]), 'two\n')
  assert.equal((await git(repo, ['show', '-s', '--format=%an <%ae>|%s', captured.commit])).trim(), 'System <system@localhost>|system: capture')
  assert.equal((await git(repo, ['rev-parse', `${captured.commit}^{tree}`])).trim(), captured.tree)
  assert.equal(await git(work, ['status', '--porcelain', '--no-renames']), 'D  committed.log\nA  staged.log\n?? new.txt\n', "the Worker's own index is left as it was: the new file is still untracked")
})

test('a capture of an unchanged worktree is the base itself', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'debug.log'), 'only an ignored file\n')
  const captured = await captureTree(repo, work, base, 'system: capture')
  assert.equal(captured.commit, base)
})

/** A repository at `path` with one commit; its own configuration names a program for each of its files, which makes `marker`. */
async function programmed(path: string, marker: string): Promise<string> {
  mkdirSync(path, { recursive: true })
  await git(path, ['init', '--quiet'])
  writeFileSync(join(path, 'inner.txt'), 'one\n')
  await git(path, ['add', '--all'])
  await git(path, ['commit', '--quiet', '-m', 'inner'])
  await git(path, ['config', 'filter.program.clean', `touch '${marker}'; cat`])
  writeFileSync(join(path, '.git', 'info', 'attributes'), '* filter=program\n')
  // Changed and of the same size, so that whoever asks for the state of this repository has to run the filter.
  writeFileSync(join(path, 'inner.txt'), 'two\n')
  return (await git(path, ['rev-parse', 'HEAD'])).trim()
}

test('a nested repository is captured as the ID of its commit and runs nothing, and a submodule that is not checked out stays as it is', async (t) => {
  const { repo, base: first } = await repository(t)
  const marker = join(scratch(t), 'ran')
  // A pattern in the place of a name: `n*` would match `new.txt` too, and `ü*`, which git quotes, `ü-new.txt`.
  const names = ['n*', 'ü*', 'link', 'plain', 'with "quotes" and ünicode', 'gone', 'file', 'under/moved', 'unborn', 'updated']
  await git(repo, ['update-index', '--index-info'], {}, { input: names.map((name) => `160000 ${first} 0\t${name}\n`).join('') })
  await git(repo, ['commit', '--quiet', '-m', 'submodules'])
  await git(repo, ['config', 'core.quotePath', 'false'])
  const base = (await git(repo, ['rev-parse', 'HEAD'])).trim()
  const work = await worktree(t, repo, base)
  const links = async (commit: string) => Object.fromEntries((await git(repo, ['ls-tree', '-r', '-z', commit])).split('\0').flatMap((line) => (line.startsWith('160000 ') ? [[line.split('\t')[1]!, line.split(' ')[2]!.split('\t')[0]!]] : [])))
  assert.equal((await captureTree(repo, work, base, 'system: capture')).commit, base, 'nothing changed')

  for (const name of ['new.txt', 'ü-new.txt']) writeFileSync(join(work, name), 'new\n')
  writeFileSync(join(work, 'plain', 'stray.txt'), 'inside a submodule\n')
  rmSync(join(work, 'gone'), { recursive: true })
  rmSync(join(work, 'file'), { recursive: true })
  writeFileSync(join(work, 'file'), 'a file now\n')
  renameSync(join(work, 'under'), join(work, 'elsewhere'))
  symlinkSync('elsewhere', join(work, 'under'))
  await git(join(work, 'unborn'), ['init', '--quiet'])
  const outside = join(scratch(t), 'outside')
  await programmed(outside, marker)
  rmSync(join(work, 'link'), { recursive: true })
  symlinkSync(outside, join(work, 'link'))
  const updated = await programmed(join(work, 'updated'), marker)
  const committed = await programmed(join(work, 'committed "ü"'), marker)
  await git(work, ['add', 'committed "ü"'])
  await git(work, ['commit', '--quiet', '-m', 'a nested repository'])
  const untracked = await programmed(join(work, 'untracked'), marker)
  rmSync(marker, { force: true })

  const { commit } = await captureTree(repo, work, base, 'system: capture')

  assert.equal(existsSync(marker), false, 'no program of a nested repository ran')
  assert.deepEqual(await links(commit), { 'n*': first, 'ü*': first, plain: first, 'with "quotes" and ünicode': first, unborn: first, updated, 'committed "ü"': committed, untracked })
  assert.deepEqual(await Promise.all(['file', 'under', 'new.txt', 'ü-new.txt'].map((path) => git(repo, ['show', `${commit}:${path}`]))), ['a file now\n', 'elsewhere', 'new\n', 'new\n'])

  await git(work, ['init', '--quiet', 'empty'])
  await assert.rejects(captureTree(repo, work, base, 'system: capture'), /git add in .*'empty\/' does not have a commit checked out/s, 'one without a commit has no ID to record')
})

test('a capture reads only the git directory that the worktree was made with, and takes the configuration of the repository from the repository', async (t) => {
  const { repo, base } = await repository(t)
  await git(repo, ['config', 'extensions.worktreeConfig', 'true'])
  const marker = join(scratch(t), 'ran')
  const program = `[filter "program"]\n\tclean = touch '${marker}'; cat\n`
  const foreign = join(scratch(t), 'foreign')
  await programmed(foreign, marker)
  rmSync(marker, { force: true })
  const other = await worktree(t, repo, base)
  const own = async (work: string) => (await git(work, ['rev-parse', '--absolute-git-dir'])).trim()
  const named = async (point: (file: string, work: string) => unknown) => {
    const work = await worktree(t, repo, base)
    writeFileSync(join(work, 'new.txt'), 'new\n')
    await point(join(work, '.git'), work)
    await assert.rejects(captureTree(repo, work, base, 'system: capture'), /is not a git repository of its own/)
    assert.equal(existsSync(marker), false, 'no program ran')
  }
  await named((file) => writeFileSync(file, `gitdir: ${join(foreign, '.git')}\n`))
  await named(async (file) => writeFileSync(file, `gitdir: ${await own(other)}\n`))
  await named((file) => writeFileSync(file, `gitdir: ${join(repo, '.git')}\n`))
  await named(async (file, work) => writeFileSync(file, `gitdir: ${join(foreign, basename(await own(work)))}\n`))
  // It names the right directory, in more bytes than are read.
  await named(async (file, work) => writeFileSync(file, `gitdir: ${await own(work)}${'/.'.repeat(50_000)}\n`))
  await named((file) => rmSync(file))
  await named((file) => (rmSync(file), symlinkSync(join(foreign, '.git'), file)))
  // A link to a file that says the right thing, and a pipe that nothing writes to.
  await named((file, work) => (renameSync(file, join(work, 'pointer')), symlinkSync('pointer', file)))
  await named((file) => (rmSync(file), execFileSync('mkfifo', [file])))
  await named((file) => (rmSync(file), renameSync(join(foreign, '.git'), file)))
  // The worktree itself, whole and somewhere else.
  await named((_, work) => (renameSync(work, `${work}-moved`), symlinkSync(`${work}-moved`, work)))

  // Its own git directory is the Worker's to write: what it says there of the common directory and the configuration is not read.
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'new.txt'), 'new\n')
  writeFileSync(join(work, '.gitattributes'), '* filter=program\n')
  const mine = await own(work)
  writeFileSync(join(mine, 'config.worktree'), program)
  writeFileSync(join(mine, 'commondir'), join(foreign, '.git'))
  await git(repo, ['config', 'core.splitIndex', 'true'])
  const { commit } = await captureTree(repo, work, base, 'system: capture')
  assert.equal(existsSync(marker), false, 'no program ran')
  assert.deepEqual(await files(repo, commit), ['.gitattributes', '.gitignore', 'new.txt', 'tracked.txt'])
  assert.deepEqual(readdirSync(join(repo, '.git')).filter((name) => name.startsWith('sharedindex.')), [], "no part of the capture's index is left in the repository")
})

test("a capture takes each edit and deletion inside the worktree's own sparse checkout, whatever the repository's own checkout leaves out, and fails where a deletion cannot be told from a file left out", async (t) => {
  const { repo } = await repository(t)
  const odd = 'b/"ü" n*'
  for (const [path, text] of [['a/one.txt', 'one\n'], ['a/gone.txt', 'gone\n'], ['b/two.txt', 'two\n'], [odd, 'odd\n']] as const) {
    mkdirSync(join(repo, path, '..'), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  await git(repo, ['add', '--all'])
  await git(repo, ['commit', '--quiet', '-m', 'directories'])
  const base = (await git(repo, ['rev-parse', 'HEAD'])).trim()
  const sparse = (dir: string, ...args: string[]) => git(dir, ['sparse-checkout', ...args])
  const edit = (work: string, path: string) => writeFileSync(join(work, path), 'edited\n')
  const own = async (work: string, part: string) => join((await git(work, ['rev-parse', '--absolute-git-dir'])).trim(), part)
  // The configuration of the repository goes on in a file that it names by a relative path.
  const included = join(repo, '.git', 'included')
  writeFileSync(included, '')
  await git(repo, ['config', 'include.path', 'included'])
  /** A git without `check-rules`, as one before 2.41. */
  const older = { PATH: `${scratch(t)}:${process.env.PATH}` }
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(older.PATH.split(':')[0]!, 'git'), `#!/bin/sh\ncase " $* " in *" check-rules "*) echo 'no check-rules' >&2; exit 129;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 })
  /** What the capture of a worktree changed, made while the repository's own checkout holds `at` alone, or everything. */
  const captured = async (at: string | undefined, act: (work: string) => unknown, env?: Record<string, string>) => {
    await (at === undefined ? sparse(repo, 'disable') : sparse(repo, 'set', at))
    const work = await worktree(t, repo, base)
    await act(work)
    const { commit } = await captureTree(repo, work, base, 'system: capture', env)
    return (await git(repo, ['diff', '--name-status', '--no-renames', '-z', base, commit])).split('\0').slice(0, -1).join(' ')
  }

  assert.equal(await captured('a', async (work) => (await sparse(work, 'add', 'b'), edit(work, 'b/two.txt'))), 'M b/two.txt', 'widened')
  assert.equal(await captured('a', async (work) => (await sparse(work, 'disable'), edit(work, 'b/two.txt'), rmSync(join(work, odd))), older), `D ${odd} M b/two.txt`, 'ended: the patterns it leaves behind are not in force, and git is not asked about them')
  assert.equal(await captured(undefined, async (work) => (await sparse(work, 'set', 'a'), edit(work, 'a/one.txt'), rmSync(join(work, 'a/gone.txt')))), 'D a/gone.txt M a/one.txt', 'narrowed')
  assert.equal(await captured('a', async (work) => (await sparse(repo, 'disable'), edit(work, 'a/one.txt'))), 'M a/one.txt', "the repository's own ended meanwhile")
  assert.equal(await captured(undefined, async (work) => (await sparse(repo, 'set', 'a'), edit(work, 'b/two.txt'))), 'M b/two.txt', "the repository's own narrowed meanwhile")
  assert.equal(await captured('a', (work) => (mkdirSync(join(work, 'b')), edit(work, 'b/two.txt'))), 'M b/two.txt', 'a file written where it was left out')
  assert.equal(await captured(undefined, async (work) => {
    edit(work, 'b/two.txt')
    edit(work, 'b/new.txt')
    await git(work, ['add', 'b'])
    await sparse(work, 'set', 'a')
  }), 'A b/new.txt M b/two.txt', 'staged, and then left out')
  assert.equal(await captured(undefined, (work) => sparse(work, 'set', '--no-cone', '/none/')), '', 'nothing but what is left out')

  const unsure = (path: string) => new RegExp(`cannot be told whether ${path} was deleted or is left out by the sparse checkout`)
  const patterns = async (work: string) => own(work, 'info/sparse-checkout')
  await assert.rejects(captured('a', async (work) => rmSync(await own(work, 'index'))), unsure('"b/.*n\\*"'), 'an index that no longer says what is left out')
  await assert.rejects(captured('a', async (work) => {
    writeFileSync(included, '[core]\n\tsparseCheckout = true\n')
    for (const part of ['index', 'config.worktree']) rmSync(await own(work, part))
  }), unsure('"b/.*n\\*"'), 'the same, with the sparse checkout on in what the configuration of the repository includes')
  writeFileSync(included, '')
  const hidden = async (work: string) => (await git(work, ['update-index', '--skip-worktree', 'a/one.txt']), rmSync(join(work, 'a/one.txt')))
  await assert.rejects(captured('a', hidden), unsure('a/one.txt'), 'marked by hand as left out')
  await assert.rejects(captured('a', async (work) => (await hidden(work), rmSync(await patterns(work)))), unsure('a/one.txt'), 'and no sparse checkout at all')
  const reading = /the sparse checkout of the worktree cannot be read/
  await assert.rejects(captured('a', async (work) => (rmSync(await patterns(work)), execFileSync('mkfifo', [await patterns(work)]))), reading)
  await assert.rejects(captured('a', async (work) => writeFileSync(await patterns(work), '\n'.repeat(1024 * 1024 + 1))), reading)
})

test('a worktree is detached at the commit, survives a prune while its directory is hidden, and is removed with its registration', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  assert.equal((await git(work, ['rev-parse', 'HEAD'])).trim(), base)
  await assert.rejects(git(work, ['symbolic-ref', '--quiet', 'HEAD']), GitError, 'HEAD names no branch')
  assert.equal((await git(repo, ['branch', '--show-current'])).trim(), 'main', "the repository's own checkout is untouched")

  renameSync(work, `${work}-hidden`)
  await git(repo, ['worktree', 'prune'])
  renameSync(`${work}-hidden`, work)
  assert.equal(await hasWorktree(repo, work), true, 'still registered after a prune')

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
  const other = await worktree(t, repo, base)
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
  const after = (what: string, call = 'add') => writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH="\${PATH#*:}"\ncase " $* " in *' worktree ${call} '*) ;; *) exec git "$@" ;; esac\ngit "$@"\n${what}\n`, { mode: 0o755 })
  rmSync(join(repo, '.git', 'info', 'attributes'))
  const inner = join(repo, 'inner')
  after(`rm '${inner}/.git'`)
  process.env.PATH = `${bin}:${saved}`
  writeFileSync(join(repo, 'tracked.txt'), 'not committed\n')
  await assert.rejects(addWorktree(repo, inner, base), GitError)
  assert.equal(readFileSync(join(repo, 'tracked.txt'), 'utf8'), 'not committed\n')
  after('exec sleep 30')
  await assert.rejects(addWorktree(repo, path, base, {}, { timeoutMs: 3_000 }), /worktree .*took longer than 3 s/)
  assert.deepEqual(await left(), [false, false], 'a registration past its limit')
  // The worktree of another caller at that path is not the call's to remove, also when git did not say so in time.
  await assert.rejects(addWorktree(repo, other, base, {}, { timeoutMs: 3_000 }), /worktree .*took longer than 3 s/)
  assert.ok(existsSync(join(other, 'tracked.txt')))
  // A removal that hangs has a limit too.
  after('exec sleep 60', 'remove')
  await git(repo, ['config', 'filter.slow.smudge', 'false'])
  writeFileSync(join(repo, '.git', 'info', 'attributes'), 'slow.txt filter=slow\n')
  const since = Date.now()
  await assert.rejects(addWorktree(repo, path, commit, {}, { timeoutMs: 3_000 }), GitError)
  assert.ok(Date.now() - since < 45_000, `the call ended after ${Date.now() - since} ms`)
  process.env.PATH = saved

  // Nor is a path that is taken.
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
