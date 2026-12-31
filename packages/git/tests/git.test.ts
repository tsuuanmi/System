/** Every test runs real git on a repository it creates in a temporary directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  addWorktree,
  captureTree,
  createBranch,
  git,
  GitError,
  hasWorktree,
  inTurn,
  pin,
  removeWorktree,
  resolve,
  snapshot,
  snapshotFolder,
} from '../src/index.ts'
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

test("a capture is one commit on the base holding the working tree: edits, new files and the Worker's own commits, and of ignored files those that are in its index", async (t) => {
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
  assert.equal(
    (await git(repo, ['rev-list', '--parents', '-n', '1', captured.commit])).trim(),
    `${captured.commit} ${base}`,
    'one commit, directly on the base',
  )
  assert.deepEqual(await files(repo, captured.commit), ['.gitignore', 'committed.log', 'new.txt', 'staged.log', 'tracked.txt'])
  assert.equal(await git(repo, ['show', `${captured.commit}:tracked.txt`]), 'two\n')
  assert.equal((await git(repo, ['show', '-s', '--format=%an <%ae>|%s', captured.commit])).trim(), 'System <system@localhost>|system: capture')
  assert.equal((await git(repo, ['rev-parse', `${captured.commit}^{tree}`])).trim(), captured.tree)
  assert.equal(
    await git(work, ['status', '--porcelain', '--no-renames']),
    'A  staged.log\n?? new.txt\n',
    "the Worker's own index is left as it was: the new file is still untracked",
  )
})

test('a file whose line ends would not come back as they are is captured where the repository refuses such a file', async (t) => {
  const { repo, base } = await repository(t)
  await git(repo, ['config', 'core.autocrlf', 'input'])
  await git(repo, ['config', 'core.safecrlf', 'true'])
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'windows.txt'), 'one\r\ntwo\r\n')
  const { commit, leftOut } = await captureTree(repo, work, base, 'system: capture')
  assert.deepEqual([await git(repo, ['show', `${commit}:windows.txt`]), leftOut], ['one\ntwo\n', undefined])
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
  const links = async (commit: string) =>
    Object.fromEntries(
      (await git(repo, ['ls-tree', '-r', '-z', commit]))
        .split('\0')
        .flatMap((line) => (line.startsWith('160000 ') ? [[line.split('\t')[1]!, line.split(' ')[2]!.split('\t')[0]!]] : [])),
    )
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
  assert.deepEqual(await Promise.all(['file', 'under', 'new.txt', 'ü-new.txt'].map((path) => git(repo, ['show', `${commit}:${path}`]))), [
    'a file now\n',
    'elsewhere',
    'new\n',
    'new\n',
  ])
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
  const deep = (work: string, levels: number, file: string) =>
    execFileSync(
      process.execPath,
      [
        '-e',
        `const fs = require('fs'); for (let i = 0; i < ${levels}; i++) { fs.mkdirSync('d'.repeat(200)); process.chdir('d'.repeat(200)) } fs.writeFileSync('${file}', '')`,
      ],
      { cwd: work },
    )
  const make = (work: string, path: string, mode?: number) => {
    mkdirSync(join(work, path))
    writeFileSync(join(work, path, 'in.txt'), 'in\n')
    close(join(work, path), mode)
  }
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, 'ü.txt'), ''), chmodSync(join(work, 'ü.txt'), 0))), ['ü.txt', 'A good.txt'], 'a new file')
  assert.deepEqual(
    await captured((work) => (writeFileSync(join(work, 'shut.txt'), 'two\n'), chmodSync(join(work, 'shut.txt'), 0))),
    ['shut.txt', 'A good.txt'],
    'a tracked file',
  )
  assert.deepEqual(
    await captured((work) => (rmSync(join(work, 'pipe')), execFileSync('mkfifo', [join(work, 'pipe')]))),
    ['pipe', 'A good.txt'],
    'a pipe in the place of a file',
  )
  assert.deepEqual(await captured((work) => make(work, 'new')), ['new/', 'A good.txt'], 'a new directory')
  assert.deepEqual(
    await captured((work) => (make(work, 'listed', 0o600), make(work, 'n*', 0o600), writeFileSync(join(work, 'nn.txt'), ''))),
    ['listed/, n*/', 'A good.txt A nn.txt'],
    'directories that can be listed and not entered',
  )
  for (const [levels, file] of [
    [21, 'f'],
    [20, 'f'.repeat(200)],
  ] as const)
    assert.deepEqual(await captured((work) => deep(work, levels, file)), [`${'d'.repeat(200)}…`, 'A good.txt'], 'a path that is too long')
  assert.deepEqual(await captured((work) => (writeFileSync(join(work, '"q" ü'), ''), chmodSync(join(work, '"q" ü'), 0))), ['"\\"q\\" ü"', 'A good.txt'])
  assert.deepEqual(await captured((work) => close(join(work, 'src'))), ['src/, src/a.txt, src/in/b.txt', 'A good.txt'], 'a tracked directory')
  assert.deepEqual(
    await captured((work) => close(join(work, 'src'), 0o600)),
    ['src/in/, src/a.txt, src/in/b.txt', 'A good.txt'],
    'a tracked directory that can be listed',
  )
  assert.deepEqual(
    await captured((work) => {
      for (const name of ['1', '2', '3', '4', 'x\ny']) writeFileSync(join(work, name), ''), chmodSync(join(work, name), 0)
    }),
    ['1, 2, 3 and 2 more', 'A good.txt'],
    'the names are a few',
  )
  assert.deepEqual(
    await captured((work) => (writeFileSync(join(work, 'x\ny'), ''), chmodSync(join(work, 'x\ny'), 0))),
    ['"x\\ny"', 'A good.txt'],
    'in one line',
  )
  assert.deepEqual(
    await captured(
      (work) => (
        make(work, 'node'),
        writeFileSync(join(work, 'a.log'), ''),
        chmodSync(join(work, 'a.log'), 0),
        symlinkSync('nowhere', join(work, 'dangling')),
        writeFileSync(join(work, '.gitignore'), 'node\n*.log\n')
      ),
    ),
    [undefined, 'M .gitignore A dangling A good.txt'],
    'what is ignored, and a link to nothing, is no loss',
  )

  // A failure that no path explains is one of the whole capture.
  const failing = join(scratch(t), 'git')
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(failing, `#!/bin/sh\n'${real}' "$@" || exit\ncase " $* " in *" add "*) exit 1;; esac\n`, { mode: 0o755 })
  const work = await worktree(t, origin, base)
  await assert.rejects(captureTree(origin, work, base, 'system: capture', { PATH: `${join(failing, '..')}:${process.env.PATH}` }), /git add in .* failed/)
  await git(origin, ['config', 'filter.broken.clean', 'false'])
  await git(origin, ['config', 'filter.broken.required', 'true'])
  writeFileSync(join(origin, '.git', 'info', 'attributes'), 'good.txt filter=broken\n')
  await assert.rejects(
    captured((work) => make(work, 'listed', 0o600)),
    /git add in .* filter 'broken' failed/s,
  )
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
  assert.deepEqual(
    readdirSync(join(repo, '.git')).filter((name) => name.startsWith('sharedindex.')),
    [],
    "no part of the capture's index is left in the repository",
  )
})

test('a repository that shows only some of its files is refused until that ends, and so is the capture of a worktree that hides one', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  const file = join(work, 'tracked.txt')
  const captured = async () => {
    const { commit } = await captureTree(repo, work, base, 'system: capture')
    return (await git(repo, ['diff', '--name-status', base, commit])).trim()
  }
  await git(work, ['update-index', '--skip-worktree', 'tracked.txt'])
  writeFileSync(file, 'edited\n')
  assert.equal(await captured(), 'M\ttracked.txt', 'a marked file that is there is taken')
  const hides = /hides \S+ \(git sparse-checkout\)/
  rmSync(file)
  await assert.rejects(captured(), hides, 'a marked file that is gone, without a sparse checkout')
  await git(work, ['reset', '--hard', '--quiet'])

  await git(work, ['sparse-checkout', 'set', '--no-cone', '/none/'])
  await assert.rejects(captured(), hides)
  // Neither leaves a mark in the index of what is hidden.
  await git(work, ['read-tree', 'HEAD'])
  await assert.rejects(captured(), hides, 'an index that was read anew')
  rmSync(join((await git(work, ['rev-parse', '--absolute-git-dir'])).trim(), 'index'))
  await assert.rejects(captured(), hides, 'an index that is gone')
  // The patterns stay behind when it ends, and hide nothing.
  await git(work, ['reset', '--quiet'])
  await git(work, ['sparse-checkout', 'disable'])
  rmSync(file)
  assert.equal(await captured(), 'D\ttracked.txt', 'a deletion after the sparse checkout ended')

  await git(repo, ['sparse-checkout', 'set', '--no-cone', '/none/'])
  const path = join(scratch(t), 'work')
  await assert.rejects(addWorktree(repo, path, base), /shows only some of its files.*git sparse-checkout disable/)
  assert.deepEqual([existsSync(path), await hasWorktree(repo, path)], [false, false], 'nothing is left')
  await git(repo, ['sparse-checkout', 'disable'])
  await addWorktree(repo, path, base)
  assert.ok(existsSync(join(path, 'tracked.txt')), 'taken once it has ended')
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

test("no hook of the repository runs, nor one that its configuration names, nothing is signed, and nothing of the caller's git environment reaches a call", async (t) => {
  const { repo, base } = await repository(t)
  const marker = join(scratch(t), 'hook-ran')
  // A git before 2.54 knows no hook of the configuration, and 2.54.0 runs one in spite of `hook.<event>.enabled`: a known limit
  // (docs/call-git.md, "Hooks and signing"). This git is asked itself, with settings of the test's own, so a setting that `git()` lacks still fails.
  const probe = join(scratch(t), 'probe-ran')
  execFileSync('git', [
    '-C',
    repo,
    ...[`hook.probe.command=touch '${probe}'; true`, 'hook.probe.event=reference-transaction', 'hook.reference-transaction.enabled=false'].flatMap(
      (setting) => ['-c', setting],
    ),
    'update-ref',
    'refs/heads/probe',
    base,
  ])
  const unstoppable = existsSync(probe)
  if (unstoppable) t.diagnostic('not proven here: that no hook of a configuration runs; this git runs them in spite of hook.<event>.enabled')
  else {
    await git(repo, ['config', 'hook.named.command', `touch '${marker}'; true`])
    await git(repo, ['config', 'hook.named.enabled', 'true'])
  }
  for (const event of ['post-checkout', 'reference-transaction', 'post-index-change', 'pre-push', 'pre-commit', 'post-commit']) {
    writeFileSync(join(repo, '.git', 'hooks', event), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
    if (!unstoppable) await git(repo, ['config', '--add', 'hook.named.event', event])
  }
  for (const name of ['tag.gpgSign', 'tag.forceSignAnnotated', 'commit.gpgSign', 'push.gpgSign']) await git(repo, ['config', name, 'true'])
  await git(repo, ['config', 'gpg.program', 'false'])
  const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE }
  process.env.GIT_DIR = join(scratch(t), 'not-a-repository')
  process.env.GIT_INDEX_FILE = join(scratch(t), 'not-an-index')
  t.after(() => {
    for (const [key, value] of [
      ['GIT_DIR', saved.dir],
      ['GIT_INDEX_FILE', saved.index],
    ] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const monitor = join(scratch(t), 'fsmonitor')
  writeFileSync(monitor, `#!/bin/sh\ntouch '${marker}'\n`)
  chmodSync(monitor, 0o755)
  await git(repo, ['config', 'core.fsmonitor', monitor])

  const work = await worktree(t, repo, base)

  assert.equal((await git(work, ['rev-parse', 'HEAD'])).trim(), base)
  await captureTree(repo, work, base, 'captured with a monitor configured')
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
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh
echo "\${SYSTEM_ATTEMPT-missing}" >> '${log}'
exec '${realGit}' "$@"
`,
  )
  chmodSync(join(bin, 'git'), 0o755)
  const savedPath = process.env.PATH
  process.env.PATH = `${bin}:${savedPath}`
  t.after(() => {
    process.env.PATH = savedPath
  })
  const env = { SYSTEM_ATTEMPT: 'marked-git' }
  const markedWork = join(scratch(t), 'work')
  await addWorktree(repo, markedWork, base, env)
  writeFileSync(join(markedWork, 'marked.txt'), 'change')
  const captured = await captureTree(repo, markedWork, base, 'marked change', env)
  await pin(repo, captured.commit, env)
  await removeWorktree(repo, markedWork, env)
  const marks = readFileSync(log, 'utf8').trim().split('\n')
  assert.ok(marks.length > 0)
  assert.ok(
    marks.every((mark) => mark === 'marked-git'),
    marks.join(', '),
  )
})

test('pin keeps a commit reachable under refs/system, waits for another process that holds the lock of its ref until it is aborted or some seconds are over, and a branch is created once at one commit', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'new.txt'), 'new\n')
  const { commit } = await captureTree(repo, work, base, 'system: capture')

  await pin(repo, commit)
  assert.equal((await git(repo, ['rev-parse', `refs/system/artifacts/${commit}`])).trim(), commit)

  // As another git holds it, for longer than the 100 ms that git waits by itself.
  const lock = join(repo, '.git', 'refs', 'system', 'artifacts', `${commit}.lock`)
  writeFileSync(lock, '')
  await assert.rejects(pin(repo, commit, {}, AbortSignal.timeout(500)), (error) => error instanceof GitError && error.exitCode === 'ABORT_ERR')
  // One left behind is given up well within the 10 seconds that the Host has for its whole stop.
  await assert.rejects(pin(repo, commit, {}, AbortSignal.timeout(6_000)), /Unable to create '.*\.lock': File exists/)
  setTimeout(() => rmSync(lock), 500)
  await pin(repo, commit)

  await createBranch(repo, 'system/w1', commit)
  await createBranch(repo, 'system/w1', commit)
  assert.equal((await git(repo, ['rev-parse', 'refs/heads/system/w1'])).trim(), commit)
  await assert.rejects(createBranch(repo, 'system/w1', base), GitError, 'an existing branch is never moved')
  assert.equal((await git(repo, ['rev-parse', 'refs/heads/system/w1'])).trim(), commit)
})

test('a call whose output passes maxBytes fails and says so, also where it has a time limit, and one that ends before it has read its input fails alone', async (t) => {
  const { repo } = await repository(t)
  const read = (maxBytes: number) => git(repo, ['cat-file', 'blob', 'HEAD:tracked.txt'], {}, { maxBytes, timeoutMs: 60_000 })
  assert.equal(await read(4), 'one\n')
  await assert.rejects(read(3), (error) => error instanceof GitError && error.tooLarge && /git cat-file .*it wrote more than 3 bytes$/.test(error.message))
  // More input than a pipe holds, for a git that reads none: the failed write must reach nobody but the call.
  await assert.rejects(
    git(repo, ['rev-parse', '--verify', '--quiet', 'nothing'], {}, { input: 'x'.repeat(20 * 1024 * 1024) }),
    (error) => error instanceof GitError && error.exitCode === 1,
  )
})

test("an empty directory argument is refused instead of running in the caller's checkout", async () => {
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

test('adds and removals of worktrees and a look for one, asked for at once in one repository and in a linked checkout of it, do not meet, also after one that fails and while a checkout goes on', {
  timeout: 300_000,
}, async (t) => {
  const { repo, base } = await repository(t)
  const [linked, first, second] = [await worktree(t, repo, base), await worktree(t, repo, base), await worktree(t, repo, base)]
  const { commit, begun, go } = await slowCheckout(t, repo)
  const [slow, third, fourth] = [join(scratch(t), 'work'), join(scratch(t), 'work'), join(scratch(t), 'work')]
  crowdedGit(t)
  const checkout = addWorktree(repo, slow, commit)
  await Promise.race([begun(), checkout])
  const failed = inTurn(repo, {}, () => Promise.reject(new Error('git failed')))
  let ended = false
  const others = Promise.all([
    assert.rejects(failed, /git failed/),
    removeWorktree(repo, first),
    addWorktree(repo, third, base),
    removeWorktree(linked, second),
    addWorktree(linked, fourth, base),
    hasWorktree(repo, linked),
  ]).finally(() => {
    ended = true
  })
  try {
    // The clock of a turn stands, so a call that waited for the checkout would wait until it ends.
    for (const until = Date.now() + 60_000; !ended && Date.now() < until; ) await new Promise((wake) => setImmediate(wake))
    assert.ok(ended, 'no call waited for the checkout')
    assert.equal((await others)[5], true)
  } finally {
    go()
  }
  await checkout
  assert.deepEqual(
    [slow, third, fourth].map((path) => existsSync(join(path, 'tracked.txt'))),
    [true, true, true],
  )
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
  t.after(() => {
    process.env.PATH = saved
  })
  const after = (what: string, call = 'add') =>
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH="\${PATH#*:}"\ncase " $* " in *' worktree ${call} '*) ;; *) exec git "$@" ;; esac\ngit "$@"\n${what}\n`, {
      mode: 0o755,
    })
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

test('a worktree whose registration a prune of another git took away while git made it is made at a second try, and no other failure is tried again', async (t) => {
  const { repo, base } = await repository(t)
  const bin = scratch(t)
  const saved = process.env.PATH
  t.after(() => {
    process.env.PATH = saved
  })
  process.env.PATH = `${bin}:${saved}`
  const work = join(scratch(t), 'work')
  const pruned = "fatal: could not open '.git/worktrees/work/locked' for writing: No such file or directory"
  /** Makes the worktree with a git whose first `worktree add` ends as `said`. */
  const add = (said: string) => {
    const first = `case "$*" in *'worktree add'*) if mkdir '${bin}/tried' 2>/dev/null; then echo "${said}" >&2; exit 128; fi ;; esac`
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH="\${PATH#*:}"\n${first}\nexec git "$@"\n`, { mode: 0o755 })
    return addWorktree(repo, work, base)
  }
  await assert.rejects(add(pruned.replace('No such file or directory', 'Permission denied')), GitError)
  rmSync(join(bin, 'tried'), { recursive: true })
  await add(pruned)
  assert.equal(await hasWorktree(repo, work), true)
})

test('a removal does not wait for ever for one that hangs', { timeout: 300_000 }, async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  let end = () => {}
  const hung = await new Promise<{ ended: Promise<void> }>((hangs) => {
    const ended = inTurn(repo, {}, () => new Promise<void>((done) => ((end = done), hangs({ ended }))))
  })
  t.after(() => (end(), hung.ended))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let removed = false
  void removeWorktree(repo, work).then(() => (removed = true))
  for (const until = Date.now() + 30_000; !removed && Date.now() < until; await new Promise((wake) => setImmediate(wake))) t.mock.timers.tick(1_000)
  assert.ok(removed, 'the removal went on')
  assert.equal(await hasWorktree(repo, work), false)
})

/** For each git process that a trace2 event file holds, its command, and how often it flushed the disk and wrote a file out without that. */
function traced(file: string): [command: string, flushes: number, writeouts: number][] {
  const processes = new Map<string, [string, number, number]>()
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const event = JSON.parse(line) as { event: string; sid: string; name?: string; category?: string; count?: number }
    const found = processes.get(event.sid) ?? ['', 0, 0]
    processes.set(event.sid, found)
    if (event.event === 'cmd_name') found[0] = event.name!
    else if (event.category === 'fsync') found[event.name === 'hardware-flush' ? 1 : 2] += event.count!
  }
  return [...processes.values()]
}

test('git flushes the objects of a capture to the disk, in one batch for its files, its pin and a new branch, whatever the repository sets', async (t) => {
  const { repo, base } = await repository(t)
  // The settings of `git()` win over those of the repository.
  await git(repo, ['config', 'core.fsync', 'none'])
  const work = await worktree(t, repo, base)
  for (const name of ['one.txt', 'two.txt']) writeFileSync(join(work, name), `${name}\n`)
  const home = scratch(t)
  const trace = join(home, 'trace')
  // `createBranch` takes no environment: git finds the trace in the configuration of the user.
  writeFileSync(join(home, '.gitconfig'), `[trace2]\n\teventTarget = ${trace}\n`)
  const saved = process.env.HOME
  t.after(() => {
    process.env.HOME = saved
  })
  process.env.HOME = home
  const flushed = async <T>(run: () => Promise<T>) => {
    writeFileSync(trace, '')
    const result = await run()
    return { result, by: traced(trace).filter(([, flushes, writeouts]) => flushes + writeouts > 0) }
  }

  const {
    result: { commit },
    by,
  } = await flushed(() => captureTree(repo, work, base, 'system: capture'))
  assert.deepEqual(
    by.map(([command]) => command),
    ['add', 'write-tree', 'commit-tree'],
  )
  assert.deepEqual(by[0], ['add', 1, 2], 'one flush of the disk for all the files, not one for each')
  for (const [name, run] of [
    ['pin', () => pin(repo, commit)],
    ['branch', () => createBranch(repo, 'feat/kept', commit)],
  ] as const)
    assert.deepEqual(
      (await flushed<void>(run)).by.map(([command]) => command),
      ['update-ref'],
      name,
    )
})

/** A folder with these files, and `snap`, which makes a snapshot of it in a new repository in `copies`. */
function folderWith(t: TestContext, held: Record<string, string>) {
  const dir = scratch(t)
  const folder = join(dir, 'notes')
  const write = (path: string, text: string) => {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  const copies = join(dir, 'copies')
  mkdirSync(folder)
  mkdirSync(copies)
  let made = 0
  const snap = (patterns: string[], of = folder) => snapshotFolder(of, patterns, join(copies, `${++made}.git`))
  for (const [path, text] of Object.entries(held)) write(path, text)
  return { dir, folder, write, copies, snap }
}

/** What a Worker finds in a checkout of the snapshot: each file with its text, a link with where it leads. */
async function checkedOut(t: TestContext, { repository, commit }: { repository: string; commit: string }): Promise<Record<string, string>> {
  const path = join(scratch(t), 'work')
  await addWorktree(repository, path, commit)
  const found = readdirSync(path, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory() && entry.name !== '.git')
    .map((entry) => {
      const file = join(entry.parentPath, entry.name)
      return [file.slice(path.length + 1), entry.isSymbolicLink() ? `-> ${readlinkSync(file)}` : readFileSync(file, 'latin1')] as const
    })
  await removeWorktree(repository, path)
  return Object.fromEntries(found.sort(([a], [b]) => (a < b ? -1 : 1)))
}

/** The text of every file whose content is in the repository, reachable or not. */
const textIn = async (repository: string) => {
  const listed = (await git(repository, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype) %(objectname)'])).split('\n')
  const blobs = listed.filter((line) => line.startsWith('blob ')).map((line) => git(repository, ['cat-file', 'blob', line.slice(5)]))
  return (await Promise.all(blobs)).sort().join('|')
}

test('a snapshot of a folder is a commit of exactly the files that match, byte for byte whatever attributes and ignore rules say, in a repository that only its owner can open', async (t) => {
  // Accents stored decomposed, as a Mac can store them, and asked for composed, and the other way round.
  const { dir, folder, write, copies, snap } = folderWith(t, {
    'a.md': 'one\r\ntwo\n$Id$\n',
    'deep/er/b.md': 'ignored',
    'deep/c.txt': 'text',
    'r\u0065\u0301sum\u0065\u0301.doc': 'decomposed',
    'caf\u00e9.doc': 'composed',
    'line\nbreak "quoted".md': 'odd',
    '.gitignore': 'deep/\n',
    '.gitattributes': '*.md text eol=lf ident working-tree-encoding=UTF-16\n',
  })
  const first = await snap(['*.md', 'r\u00e9sum\u00e9.*', 'cafe\u0301.*'])
  const expected = {
    'a.md': 'one\r\ntwo\n$Id$\n',
    'caf\u00e9.doc': 'composed',
    'deep/er/b.md': 'ignored',
    'line\nbreak "quoted".md': 'odd',
    'r\u0065\u0301sum\u0065\u0301.doc': 'decomposed',
  }
  assert.deepEqual(await checkedOut(t, first), expected)
  assert.deepEqual([first.repository, first.tree], [join(copies, '1.git'), await resolve(first.repository, first.commit, 'tree')])
  // Whatever the configuration of the user opens to others.
  const own = process.env.HOME
  t.after(() => {
    process.env.HOME = own
  })
  process.env.HOME = dir
  writeFileSync(join(dir, '.gitconfig'), '[core]\n\tsharedRepository = all\n')
  const again = await snap(['*.md', 'r\u00e9sum\u00e9.*', 'cafe\u0301.*'])
  assert.deepEqual(await checkedOut(t, again), expected)
  process.env.HOME = own
  for (const { repository } of [first, again]) assert.equal(statSync(repository).mode & 0o777, 0o700)
  assert.deepEqual([again.commit, again.tree], [first.commit, first.tree], 'the same files are the same commit')
  assert.equal(await git(first.repository, ['show', '--no-patch', '--format=%at %ct', first.commit]), '0 0\n', 'also at another time')

  // As long as before and with its old time: only its bytes tell.
  const { atime, mtime } = statSync(join(folder, 'a.md'))
  write('a.md', 'ONE\r\ntwo\n$Id$\n')
  utimesSync(join(folder, 'a.md'), atime, mtime)
  rmSync(join(folder, 'deep/er/b.md'))
  const second = await snap(['*.md', ':!line*'])
  assert.deepEqual(await checkedOut(t, second), { 'a.md': 'ONE\r\ntwo\n$Id$\n' })
  assert.equal(await textIn(second.repository), 'ONE\r\ntwo\n$Id$\n')
  assert.equal(await git(second.repository, ['for-each-ref']), '')
  // Beside what git makes itself nothing is left, such as an index with the names of files that no pattern asks for.
  assert.deepEqual(readdirSync(second.repository).sort(), ['HEAD', 'config', 'info', 'objects', 'refs'])
  await assert.rejects(snapshotFolder(folder, ['*.md'], second.repository), /EEXIST/)
  assert.deepEqual(await checkedOut(t, second), { 'a.md': 'ONE\r\ntwo\n$Id$\n' }, 'one that is there is left alone')
})

test('names that begin with a dot and links are left out of a snapshot of a folder at any depth, and the files of a repository inside it are read as files', async (t) => {
  const { dir, folder, write, snap } = folderWith(t, {
    'a.md': 'a',
    '.b.md': 'hidden',
    'deep/.hidden/c.md': 'hidden',
    'deep/.d.md': 'hidden',
    'nested/e.md': 'committed',
    'nested/deep/f.md': 'not committed',
    'empty/g.txt': 'no match',
  })
  await git(join(folder, 'nested'), ['init', '--quiet'])
  await git(join(folder, 'nested'), ['add', 'e.md'])
  await git(join(folder, 'nested'), ['commit', '--quiet', '-m', 'first'])
  await git(join(folder, 'empty'), ['init', '--quiet'])
  mkdirSync(join(dir, 'outside'))
  writeFileSync(join(dir, 'outside', 'secret.md'), 'secret')
  symlinkSync(join(dir, 'outside', 'secret.md'), join(folder, 'link.md'))
  symlinkSync(join(dir, 'outside'), join(folder, 'deep', 'linked.md'))
  write('deep/h.md', 'h')
  assert.deepEqual(await checkedOut(t, await snap(['*'])), {
    'a.md': 'a',
    'deep/h.md': 'h',
    'empty/g.txt': 'no match',
    'nested/deep/f.md': 'not committed',
    'nested/e.md': 'committed',
  })
})

/** Each entry of a folder with its kind, mode, times and content. */
const stateOf = (folder: string) =>
  ['', ...(readdirSync(folder, { recursive: true }) as string[]).sort()].map((path) => {
    const file = join(folder, path)
    const { mode, mtimeNs, ctimeNs, ino } = lstatSync(file, { bigint: true })
    return [path, mode, mtimeNs, ctimeNs, ino, lstatSync(file).isFile() ? readFileSync(file, 'latin1') : '']
  })

test('two snapshots change nothing in a folder, also when it is a repository with uncommitted changes, whose files are read as they are', async (t) => {
  const { folder, write, snap } = folderWith(t, { 'a.md': 'committed', 'deep/b.md': 'b' })
  for (const repo of [false, true]) {
    if (repo) {
      await git(folder, ['init', '--quiet', '--initial-branch=main'])
      await git(folder, ['add', '--all'])
      await git(folder, ['commit', '--quiet', '-m', 'first'])
      write('a.md', 'staged')
      await git(folder, ['add', 'a.md'])
      write('a.md', 'edited')
      write('new.md', 'untracked')
    }
    const before = stateOf(folder)
    const { repository, commit } = await snap(['*.md'])
    await snap(['deep'])
    assert.deepEqual(stateOf(folder), before)
    assert.deepEqual(await files(repository, commit), repo ? ['a.md', 'deep/b.md', 'new.md'] : ['a.md', 'deep/b.md'])
    if (repo) assert.equal(await git(repository, ['show', `${commit}:a.md`]), 'edited')
  }
  assert.equal(await git(folder, ['status', '--porcelain']), 'MM a.md\n?? new.md\n')
})

test('a folder that cannot be read whole gives no snapshot but the cause, and one that changes while it is read is read again', async (t) => {
  const { dir, folder, write, copies, snap } = folderWith(t, { 'a.md': 'a', 'closed/b.md': 'b', 'c.txt': 'c' })
  await assert.rejects(snap(['*.md'], join(dir, 'absent')), /absent could not be read: ENOENT/)
  await assert.rejects(snap(['*.md'], join(folder, 'a.md')), /a\.md could not be read: .*not a directory/i)
  await assert.rejects(snap(['*.pdf']), /notes could not be read: no file in it matches \*\.pdf/)
  await assert.rejects(snap([':(nonsense)a']), /notes could not be read: .*nonsense/)
  for (const [path, mode] of [
    ['a.md', 0o200],
    ['closed', 0o300],
    // Its names can be listed, and its files not opened.
    ['closed', 0o600],
  ] as const) {
    const whole = statSync(join(folder, path)).mode
    chmodSync(join(folder, path), mode)
    try {
      await assert.rejects(
        snap(['*.md']),
        new RegExp(`notes could not be read: .*permission denied.*${path}|notes could not be read: .*${path}.*permission denied`, 'is'),
      )
    } finally {
      chmodSync(join(folder, path), whole)
    }
  }
  // A file that no pattern asks for need not be readable.
  chmodSync(join(folder, 'c.txt'), 0)
  assert.deepEqual(readdirSync(copies), [], 'a snapshot that was not made leaves nothing')
  assert.deepEqual(await checkedOut(t, await snap(['*.md'])), { 'a.md': 'a', 'closed/b.md': 'b' })

  // A `git` first on the PATH writes to the folder after the files were read: once, then each time.
  const bin = join(dir, 'bin')
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  mkdirSync(bin)
  const wrapper = (rest: string) =>
    writeFileSync(join(bin, 'git'), `#!/bin/sh\n'${real}' "$@" || exit\ncase "$*" in *'update-index --add'*) ${rest};; esac\n`, { mode: 0o755 })
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
  })
  process.env.PATH = `${bin}:${path}`
  wrapper(`test -e '${dir}/once' || { touch '${dir}/once'; printf changed >'${folder}/a.md'; }`)
  // Without the text that the first reading found.
  assert.equal(await textIn((await snap(['*.md'])).repository), 'b|changed')
  assert.ok(existsSync(join(dir, 'once')))
  // One that comes after its directory was walked, as one moved there does.
  writeFileSync(
    join(bin, 'git'),
    `#!/bin/sh\ncase "$*" in *'update-index --index-info'*) test -e '${folder}/late.md' || printf late >'${folder}/late.md';; esac\nexec '${real}' "$@"\n`,
  )
  assert.deepEqual(Object.keys(await checkedOut(t, await snap(['*.md']))), ['a.md', 'closed/b.md', 'late.md'])
  wrapper(`printf x >>'${folder}/a.md'`)
  await assert.rejects(snap(['*.md']), /notes could not be read: .*a\.md changed while/)
  process.env.PATH = path
  write('a.md', 'a')
})
