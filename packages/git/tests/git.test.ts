/** Every test runs real git on a repository it creates in a temporary directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs, { chmodSync, closeSync, constants, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { getEventListeners } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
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

test('snapshot pins a ref to its exact commit and tree, also of a commit that has a replacement, and an unknown ref is an error', async (t) => {
  const { repo, base } = await repository(t)
  const pinned = await snapshot(join(repo, '.'), 'main')
  assert.deepEqual(pinned, { repository: repo, commit: base, tree: (await git(repo, ['rev-parse', 'main^{tree}'])).trim() })
  const other = (await git(repo, ['commit-tree', (await git(repo, ['mktree'])).trim(), '-m', 'empty'])).trim()
  await git(repo, ['replace', base, other])
  assert.deepEqual(await snapshot(repo, 'main'), pinned, 'a replacement is not followed')
  const work = await worktree(t, repo, base)
  assert.equal((await captureTree(repo, work, base, 'system: capture')).commit, base, 'nor by the checkout and its capture')
  await assert.rejects(snapshot(repo, 'no-such-branch'), /could not resolve no-such-branch/)
  assert.equal(await resolve(repo, 'no-such-branch'), undefined)
})

test('a capture is one commit on the base holding the working tree: edits, new files and the Worker\'s own commits, and of ignored files those that are in its index', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'tracked.txt'), 'two\n')
  for (const name of ['committed.log', 'staged.log', 'debug.log']) writeFileSync(join(work, name), 'ignored\n')
  await git(work, ['add', '--force', 'committed.log'])
  await git(work, ['commit', '--quiet', '-am', "the Worker's own commit"])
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
  assert.equal(await git(work, ['status', '--porcelain', '--no-renames']), 'A  staged.log\n?? new.txt\n', "the Worker's own index is left as it was: the new file is still untracked")
})

test('a file taken out of the index without a commit is not in the capture when it is ignored, and stays when it is not', async (t) => {
  const { repo, base: first } = await repository(t)
  const odd = 'ü "n*".txt'
  for (const name of ['kept.log', odd, 'again.txt']) writeFileSync(join(repo, name), 'one\n')
  await git(repo, ['add', '--all', '--force'])
  await git(repo, ['update-index', '--add', '--cacheinfo', `160000,${first},module`])
  await git(repo, ['commit', '--quiet', '-m', 'more'])
  const base = (await git(repo, ['rev-parse', 'HEAD'])).trim()
  const work = await worktree(t, repo, base)
  await git(work, ['rm', '--quiet', '--cached', 'tracked.txt', odd, 'again.txt', 'module'])
  writeFileSync(join(work, '.gitignore'), '*.log\ntracked.txt\nü*\nmodule\n')
  assert.deepEqual(await files(repo, (await captureTree(repo, work, base, 'system: capture')).commit), ['.gitignore', 'again.txt', 'kept.log'])

  // The configuration of the worktree says otherwise what is ignored, and an index that is gone took nothing out.
  await git(repo, ['config', 'extensions.worktreeConfig', 'true'])
  const everything = join(scratch(t), 'everything')
  writeFileSync(everything, '*.txt\n')
  await git(repo, ['config', 'core.excludesFile', everything])
  const other = await worktree(t, repo, base)
  await git(other, ['config', '--worktree', 'core.excludesFile', '/dev/null'])
  assert.equal((await captureTree(repo, other, base, 'system: capture')).commit, base)
  rmSync(join((await git(other, ['rev-parse', '--absolute-git-dir'])).trim(), 'index'))
  assert.equal((await captureTree(repo, other, base, 'system: capture')).commit, base)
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

test('a submodule of the base is captured as the ID of its commit, or stays as it is when it is not checked out, a nested repository is left out and named, and neither runs anything', async (t) => {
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
  await programmed(join(work, 'committed "ü"'), marker)
  await git(work, ['add', 'committed "ü"'])
  await git(work, ['commit', '--quiet', '-m', 'a nested repository'])
  await programmed(join(work, 'untracked'), marker)
  // A setting of submodules that would hide it from git's comparison.
  writeFileSync(join(work, '.gitmodules'), '[submodule "untracked"]\n\tpath = untracked\n\turl = nowhere\n\tignore = all\n')
  await git(work, ['init', '--quiet', 'empty'])
  // One of the base that moved: its commit is no new one.
  await git(work, ['update-index', '--add', '--cacheinfo', `160000,${first},moved`])
  await git(work, ['commit', '--quiet', '-m', 'moved'])
  mkdirSync(join(work, 'moved'))
  rmSync(marker, { force: true })

  const { commit, leftOut } = await captureTree(repo, work, base, 'system: capture')

  assert.equal(existsSync(marker), false, 'no program of a nested repository ran')
  assert.deepEqual(await links(commit), { 'n*': first, 'ü*': first, plain: first, 'with "quotes" and ünicode': first, unborn: first, updated, moved: first })
  assert.equal(leftOut, 'empty/, committed "ü", untracked')
  assert.deepEqual(await Promise.all(['file', 'under', 'new.txt', 'ü-new.txt'].map((path) => git(repo, ['show', `${commit}:${path}`]))), ['a file now\n', 'elsewhere', 'new\n', 'new\n'])
})

test('what git cannot read is left out and named, the rest is captured, and the commit says so', async (t) => {
  const { repo: origin } = await repository(t)
  for (const path of ['src/a.txt', 'src/in/b.txt', 'pipe', 'shut.txt']) {
    mkdirSync(join(origin, path, '..'), { recursive: true })
    writeFileSync(join(origin, path), 'one\n')
  }
  await git(origin, ['add', '--all'])
  await git(origin, ['commit', '--quiet', '-m', 'more'])
  const base = (await git(origin, ['rev-parse', 'HEAD'])).trim()
  const closed: string[] = []
  // Opened again before the directory that holds them is removed.
  t.after(() => closed.forEach((path) => chmodSync(path, 0o700)))
  const close = (path: string, mode = 0) => (closed.unshift(path), chmodSync(path, mode))
  /** What a capture beside a good file left out, and what it changed. */
  const captured = async (act: (work: string) => unknown) => {
    const work = await worktree(t, origin, base)
    writeFileSync(join(work, 'good.txt'), 'good\n')
    await act(work)
    const { commit, leftOut } = await captureTree(origin, work, base, 'system: capture')
    if (leftOut !== undefined) assert.equal(await git(origin, ['show', '-s', '--format=%(trailers:key=Left-Out,valueonly)', commit]), `${leftOut}\n\n`)
    return [leftOut, (await git(origin, ['diff', '--name-status', '--no-renames', '-z', base, commit])).split('\0').slice(0, -1).join(' ')]
  }
  // Made from inside: its path is longer than a call takes.
  const deep = (work: string, levels: number, file: string) => execFileSync(process.execPath, ['-e', `const fs = require('fs'); for (let i = 0; i < ${levels}; i++) { fs.mkdirSync('d'.repeat(200)); process.chdir('d'.repeat(200)) } fs.writeFileSync('${file}', '')`], { cwd: work })
  const make = (work: string, path: string, mode?: number) => {
    mkdirSync(join(work, path))
    writeFileSync(join(work, path, 'in.txt'), 'in\n')
    close(join(work, path), mode)
  }
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, 'ü.txt'), ''), chmodSync(join(work, 'ü.txt'), 0))), ['ü.txt', 'A good.txt'], 'a new file')
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, 'shut.txt'), 'two\n'), chmodSync(join(work, 'shut.txt'), 0))), ['shut.txt', 'A good.txt'], 'a tracked file')
  assert.deepEqual(await captured((work) => (rmSync(join(work, 'pipe')), execFileSync('mkfifo', [join(work, 'pipe')]))), ['pipe', 'A good.txt'], 'a pipe in the place of a file')
  assert.deepEqual(await captured((work) => make(work, 'new')), ['new/', 'A good.txt'], 'a new directory')
  assert.deepEqual(await captured((work) => (make(work, 'listed', 0o600), make(work, 'n*', 0o600), writeFileSync(join(work, 'nn.txt'), ''))), ['listed/, n*/', 'A good.txt A nn.txt'], 'directories that can be listed and not entered')
  for (const [levels, file] of [[21, 'f'], [20, 'f'.repeat(200)]] as const) assert.deepEqual(await captured((work) => deep(work, levels, file)), [`${'d'.repeat(200)}…`, 'A good.txt'], 'a path that is too long')
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, '"q" ü'), ''), chmodSync(join(work, '"q" ü'), 0))), ['"\\"q\\" ü"', 'A good.txt'])
  assert.deepEqual(await captured((work) => close(join(work, 'src'))), ['src/, src/a.txt, src/in/b.txt', 'A good.txt'], 'a tracked directory')
  assert.deepEqual(await captured((work) => close(join(work, 'src'), 0o600)), ['src/in/, src/a.txt, src/in/b.txt', 'A good.txt'], 'a tracked directory that can be listed')
  assert.deepEqual(await captured((work) => {
    for (const name of ['1', '2', '3', '4', 'x\ny']) (writeFileSync(join(work, name), ''), chmodSync(join(work, name), 0))
  }), ['1, 2, 3 and 2 more', 'A good.txt'], 'the names are a few')
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, 'x\ny'), ''), chmodSync(join(work, 'x\ny'), 0))), ['"x\\ny"', 'A good.txt'], 'in one line')
  assert.deepEqual(await captured((work) => (make(work, 'node'), writeFileSync(join(work, 'a.log'), ''), chmodSync(join(work, 'a.log'), 0), symlinkSync('nowhere', join(work, 'dangling')), writeFileSync(join(work, '.gitignore'), 'node\n*.log\n'))), [undefined, 'M .gitignore A dangling A good.txt'], 'what is ignored, and a link to nothing, is no loss')

  // A failure that no path explains is one of the whole capture.
  const failing = join(scratch(t), 'git')
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(failing, `#!/bin/sh\n'${real}' "$@" || exit\ncase " $* " in *" add "*) exit 1;; esac\n`, { mode: 0o755 })
  const work = await worktree(t, origin, base)
  await assert.rejects(captureTree(origin, work, base, 'system: capture', { PATH: `${join(failing, '..')}:${process.env.PATH}` }), /git add in .* failed/)
  await git(origin, ['config', 'filter.broken.clean', 'false'])
  await git(origin, ['config', 'filter.broken.required', 'true'])
  writeFileSync(join(origin, '.git', 'info', 'attributes'), 'good.txt filter=broken\n')
  await assert.rejects(captured((work) => make(work, 'listed', 0o600)), /git add in .* filter 'broken' failed/s)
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

test('no hook of the repository runs, nor one that its configuration names, nothing is signed, and nothing of the caller\'s git environment reaches a call', async (t) => {
  const { repo, base } = await repository(t)
  const marker = join(scratch(t), 'hook-ran')
  const hook = join(repo, '.git', 'hooks', 'post-checkout')
  writeFileSync(hook, `#!/bin/sh\ntouch ${marker}\n`)
  chmodSync(hook, 0o755)
  // A git before 2.54 knows no hook of the configuration.
  await git(repo, ['config', 'hook.named.command', `touch '${marker}'; true`])
  await git(repo, ['config', 'hook.named.enabled', 'true'])
  for (const event of ['post-checkout', 'reference-transaction', 'post-index-change', 'pre-push', 'pre-commit', 'post-commit']) await git(repo, ['config', '--add', 'hook.named.event', event])
  for (const name of ['tag.gpgSign', 'tag.forceSignAnnotated', 'commit.gpgSign', 'push.gpgSign']) await git(repo, ['config', name, 'true'])
  await git(repo, ['config', 'gpg.program', 'false'])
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
  await pin(repo, base)
  await snapshot(repo)
  await git(repo, ['tag', '--annotate', '-m', 'a tag', 'v1'])
  await git(work, ['commit', '--quiet', '--allow-empty', '-m', 'empty'])
  const remote = join(scratch(t), 'remote')
  await git(repo, ['init', '--quiet', '--bare', remote])
  await git(repo, ['push', '--quiet', remote, 'v1'])
  assert.equal(existsSync(marker), false, 'no hook ran')

  // Every preparation, capture and cleanup command must keep an explicit Attempt environment.
  const bin = scratch(t)
  const log = join(bin, 'marks')
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh
echo "\${SYSTEM_ATTEMPT-missing}" >> '${log}'
exec '${realGit}' "$@"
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

test('adds and removals of worktrees and a look for one, asked for at once in one repository and in a linked checkout of it, do not meet, also after one that fails and while a checkout goes on', { timeout: 300_000 }, async (t) => {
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

test('a checkout that fails, is aborted or passes its limit leaves neither the worktree nor its registration', { timeout: 300_000 }, async (t) => {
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

test('a removal does not wait for ever for one that hangs', { timeout: 300_000 }, async (t) => {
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
  for (const until = Date.now() + 120_000; !removed && Date.now() < until;) {
    t.mock.timers.tick(1_000)
    await new Promise((wake) => setImmediate(wake))
  }
  assert.ok(removed, 'the removal went on')
  assert.equal(await hasWorktree(repo, work), false)
})

/** The git processes that a trace2 event file holds: the command of each and how often it flushed to the disk. */
function traced(file: string): { command: string; flushes: number; writeouts: number }[] {
  const processes = new Map<string, { command: string; flushes: number; writeouts: number }>()
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const event = JSON.parse(line) as { event: string; sid: string; name?: string; category?: string; count?: number }
    const found = processes.get(event.sid) ?? { command: '', flushes: 0, writeouts: 0 }
    processes.set(event.sid, found)
    if (event.event === 'cmd_name') found.command = event.name!
    else if (event.category === 'fsync' && event.name === 'hardware-flush') found.flushes += event.count!
    else if (event.category === 'fsync' && event.name === 'writeout-only') found.writeouts += event.count!
  }
  return [...processes.values()]
}

test('the objects of a capture are flushed to the disk, in one batch for its files, and so are its pin and a new branch', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  for (const name of ['one.txt', 'two.txt']) writeFileSync(join(work, name), `${name}\n`)
  const home = scratch(t)
  const trace = join(home, 'trace')
  const env = { GIT_TRACE2_EVENT: trace }
  const ran = (command: string) => traced(trace).filter((found) => found.command === command)

  const { commit } = await captureTree(repo, work, base, 'system: capture', env)
  for (const command of ['add', 'write-tree', 'commit-tree']) assert.ok(ran(command).some(({ flushes }) => flushes > 0), `${command} flushes what it wrote`)
  // One flush of the disk for all the files, not one for each.
  assert.deepEqual(ran('add').map(({ flushes, writeouts }) => [flushes, writeouts]), [[1, 2]])

  await pin(repo, commit, env)
  assert.deepEqual(ran('update-ref').map(({ flushes }) => flushes > 0), [true], 'the ref of the artifact')

  // `createBranch` takes no environment: git finds the trace in the configuration of the user.
  const saved = process.env.HOME
  t.after(() => { process.env.HOME = saved })
  writeFileSync(join(home, '.gitconfig'), `[trace2]\n\teventTarget = ${trace}\n`)
  writeFileSync(trace, '')
  process.env.HOME = home
  await createBranch(repo, 'feat/kept', commit)
  assert.deepEqual(ran('update-ref').map(({ flushes }) => flushes > 0), [true], 'the branch')
})

/** The paths that are flushed from here on; `before` runs ahead of each flush, and `most` is how many were under way at once. An open that waits, as that of a pipe can, is let go after 5 seconds and told in `waited`. */
function watchFlushes(t: TestContext, before: () => unknown = () => {}): { flushed: string[]; waited: string[]; most: () => number } {
  const flushed: string[] = []
  const waited: string[] = []
  let under = 0
  let most = 0
  const open = fs.promises.open
  t.after(() => syncBuiltinESMExports())
  t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
    const path = String(args[0])
    const writer = setTimeout(() => {
      waited.push(path)
      closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK))
    }, 5_000)
    const file = await open(...args).finally(() => clearTimeout(writer))
    const sync = file.sync.bind(file)
    file.sync = async () => {
      most = Math.max(most, ++under)
      try {
        await before()
        await sync()
      } finally {
        under--
      }
      flushed.push(path)
    }
    return file
  })
  syncBuiltinESMExports()
  return { flushed, waited, most: () => most }
}

test('a capture flushes what the Worker stored with its own git, which git does not write again, loose or packed', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  // As a Worker runs it: without the settings of `git()`.
  const own = (...args: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=Worker', '-c', 'user.email=worker@localhost', ...args], { encoding: 'utf8' }).trim()
  mkdirSync(join(work, 'dir'))
  writeFileSync(join(work, 'dir', 'committed.txt'), 'committed\n')
  // More files than are flushed at once, and one whose name git could take for a revision.
  for (let at = 0; at < 40; at++) writeFileSync(join(work, 'dir', `${at}.txt`), `${at}\n`)
  writeFileSync(join(work, 'HEAD'), 'a file\n')
  own('add', 'dir', 'HEAD')
  own('commit', '--quiet', '-m', "the Worker's own commit")
  writeFileSync(join(work, 'added.txt'), 'added\n')
  own('add', 'added.txt')
  const stored = ['HEAD:dir', 'HEAD:dir/committed.txt', ':added.txt', 'HEAD:HEAD'].map((name) => own('rev-parse', name))
  stored.push(...own('ls-tree', '--object-only', 'HEAD:dir').split('\n'))

  // Each flush is held, so that those under way at once are counted.
  const { flushed, most } = watchFlushes(t, () => new Promise((done) => setTimeout(done, 10)))
  const joined = t.mock.method(AbortSignal, 'any')
  const objects = join(repo, '.git', 'objects')
  const loose = (id: string) => join(objects, id.slice(0, 2), id.slice(2))

  const first = await captureTree(repo, work, base, 'system: capture')
  assert.deepEqual([...stored, first.commit, first.tree].filter((id) => !flushed.includes(loose(id))), [], 'every object the capture adds to its base')
  assert.ok(!flushed.includes(loose(own('rev-parse', 'HEAD'))), "the Worker's commit, which no record names")
  assert.equal(most(), 2, 'of the 4 file threads of Node, 2 stay free')
  assert.deepEqual(getEventListeners(joined.mock.calls[0]!.result!, 'abort'), [], 'nothing listens on the limit of a flush that ended')

  // As `git gc` leaves them: in a pack, which the capture cannot tell apart from the others.
  own('repack', '-a', '-d', '--quiet')
  flushed.length = 0
  await captureTree(repo, work, base, 'system: capture')
  const packs = readdirSync(join(objects, 'pack')).filter((name) => /\.(pack|idx)$/.test(name)).map((name) => join(objects, 'pack', name))
  assert.deepEqual(packs.filter((path) => !flushed.includes(path)), [], 'the packs')
  assert.equal(packs.length, 2)

  // A second pack: the flushes of packs are no more at once.
  execFileSync('git', ['-C', repo, 'pack-objects', '--quiet', join(objects, 'pack', 'pack')], { input: `${base}\n` })
  const before = most()
  flushed.length = 0
  await captureTree(repo, work, base, 'system: capture')
  assert.deepEqual([flushed.filter((path) => path.startsWith(join(objects, 'pack'))).length, before, most()], [4, 2, 2])
})

test('an object that cannot be flushed costs a capture nothing and keeps no other from the disk, and a stop still ends it', { timeout: 60_000 }, async (t) => {
  const { repo, base } = await repository(t)
  mkdirSync(join(repo, 'dir'))
  writeFileSync(join(repo, 'dir', 'kept.txt'), 'kept\n')
  await git(repo, ['add', 'dir'])
  await git(repo, ['commit', '--quiet', '-m', 'a directory'])
  const head = (await git(repo, ['rev-parse', 'HEAD'])).trim()
  const work = await worktree(t, repo, head)
  for (let at = 0; at < 40; at++) writeFileSync(join(work, `${at}.txt`), `${at}\n`)
  const own = (...args: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=Worker', '-c', 'user.email=worker@localhost', ...args], { encoding: 'utf8' }).trim()
  own('add', '--all')
  const loose = (id: string) => join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2))
  // One may not be opened, and the open of a pipe waits for a writer.
  const [closed, pipe, ...others] = Array.from({ length: 40 }, (_, at) => loose(own('rev-parse', `:${at}.txt`))) as [string, string, ...string[]]
  chmodSync(closed, 0)
  rmSync(pipe)
  execFileSync('mkfifo', [pipe])
  let stop: AbortController | undefined
  const { flushed, waited } = watchFlushes(t, () => stop?.abort())

  assert.notEqual((await captureTree(repo, work, head, 'system: capture')).commit, head)
  assert.deepEqual([others.filter((path) => !flushed.includes(path)), waited], [[], []])

  stop = new AbortController()
  await assert.rejects(captureTree(repo, work, head, 'system: capture', {}, stop.signal), { name: 'AbortError' })

  // Nor does a listing that git cannot finish: a pipe is in place of a tree of the base, which the capture itself does not
  // open once the Worker committed another and put the files back.
  stop = undefined
  const tree = loose(own('rev-parse', 'HEAD:dir'))
  writeFileSync(join(work, 'dir', 'kept.txt'), 'changed\n')
  own('commit', '--quiet', '-am', 'changed')
  writeFileSync(join(work, 'dir', 'kept.txt'), 'kept\n')
  // And a listing that fails: that tree is damaged.
  rmSync(tree)
  writeFileSync(tree, 'damaged')
  assert.notEqual((await captureTree(repo, work, head, 'system: capture')).commit, head)

  rmSync(tree)
  execFileSync('mkfifo', [tree])
  assert.notEqual((await captureTree(repo, work, head, 'system: capture')).commit, head)
  // The limit ended git too: no child of this process stays, which would be one that reads the pipe.
  for (let at = 0; process.getActiveResourcesInfo().includes('ProcessWrap'); at++) {
    if (at === 500) {
      closeSync(openSync(tree, constants.O_WRONLY | constants.O_NONBLOCK))
      assert.fail('git still reads the pipe')
    }
    await new Promise((done) => setTimeout(done, 10))
  }
})

test('the listing and the flush of a capture have one limit, at whose end it returns the commit it made', { timeout: 30_000 }, async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'added.txt'), 'added\n')
  // A disk that does not come back from a flush.
  let reached = () => {}
  let release = () => {}
  const flushing = new Promise<void>((done) => { reached = done })
  const held = new Promise<void>((done) => { release = done })
  const open = fs.promises.open
  let opened = 0
  let synced = 0
  let closed = 0
  t.after(() => (release(), syncBuiltinESMExports()))
  t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
    opened++
    const file = await open(...args)
    // As many as are under way at once, of the commit, its tree and the file.
    file.sync = () => (++synced === 2 && reached(), held)
    const close = file.close.bind(file)
    file.close = async () => (await close(), void closed++)
    return file
  })
  syncBuiltinESMExports()
  const real = setTimeout
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const mocked = setTimeout
  let atOnce = false
  const timers = t.mock.method(globalThis, 'setTimeout', (run: () => void, ms: number) => {
    const timer = mocked(run, ms)
    // Before git can have listed anything.
    if (atOnce && ms === 10_000) queueMicrotask(() => t.mock.timers.tick(ms))
    return timer
  })
  const limits = () => timers.mock.calls.filter(({ arguments: [, ms] }) => ms === 10_000).length
  const capture = () => captureTree(repo, work, base, 'system: capture')
  const given = async (captured: ReturnType<typeof capture>) => {
    const late = new Promise<'still running'>((done) => real(done, 5_000, 'still running').unref())
    const result = await Promise.race([captured, late])
    assert.ok(result !== 'still running', 'the capture is still running')
    assert.notEqual(result.commit, base)
  }

  const captured = capture()
  await flushing
  t.mock.timers.tick(10_000)
  await given(captured)
  assert.equal(limits(), 1, 'one limit, not one for each')
  // The disk comes back: the two that were under way end, and the third is not begun.
  release()
  while (closed < 2) await new Promise(setImmediate)
  await new Promise(setImmediate)
  assert.equal(opened, 2, 'nothing is opened once the limit has ended the step')

  atOnce = true
  opened = 0
  await given(capture())
  assert.equal(opened, 0, 'the listing is under it')
})

test('a capture flushes what it adds in a partial clone whose Worker checked out a newer commit', async (t) => {
  const { repo: origin, base } = await repository(t)
  for (const text of ['middle', 'newer']) {
    writeFileSync(join(origin, 'tracked.txt'), `${text}\n`)
    writeFileSync(join(origin, 'outside.txt'), `outside ${text}\n`)
    await git(origin, ['add', '.'])
    await git(origin, ['commit', '--quiet', '-m', text])
  }
  await git(origin, ['config', 'uploadpack.allowFilter', 'true'])
  const repo = join(scratch(t), 'clone')
  // Plain git fetches what a checkout lacks.
  const plain = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  plain(origin, 'clone', '--quiet', '--no-checkout', '--filter=tree:0', `file://${origin}`, repo)
  plain(repo, 'checkout', '--quiet', base)
  const work = await worktree(t, repo, base)
  // The blob of the file that the sparse checkout leaves out is never fetched.
  plain(work, 'sparse-checkout', 'set', '--no-cone', '/*', '!/outside.txt')
  plain(work, 'checkout', '--quiet', 'origin/main')
  writeFileSync(join(work, 'added.txt'), 'added\n')
  plain(work, 'add', 'added.txt')
  const added = plain(work, 'rev-parse', ':added.txt')
  const { flushed } = watchFlushes(t)

  await captureTree(repo, work, base, 'system: capture')
  const objects = join(repo, '.git', 'objects')
  const packs = readdirSync(join(objects, 'pack')).filter((name) => /\.(pack|idx)$/.test(name)).map((name) => join(objects, 'pack', name))
  assert.deepEqual([join(objects, added.slice(0, 2), added.slice(2)), ...packs].filter((path) => !flushed.includes(path)), [])
})
