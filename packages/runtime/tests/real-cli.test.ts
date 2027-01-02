/**
 * The Workers against the real CLIs and their sandboxes. The run of `claude` costs a few cents and needs a login, the token of
 * `claude setup-token` in CLAUDE_CODE_OAUTH_TOKEN, so it runs only when asked:
 * `SYSTEM_REAL_CLAUDE=1 node --test packages/runtime/tests/real-cli.test.ts`. The sandbox of
 * `codex` needs no real login and no model, so it runs wherever that CLI is installed.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { claudeCodeWorkers } from '../src/claude-code.ts'
import { codexWorkers, type CodexConfig } from '../src/codex.ts'
import { gitMounts, workerEnv } from '../src/index.ts'
import { inNamespace } from '@system/work/processes'
import { standInAccount } from './support/claude.ts'
import { bootTree, fakeCodex, git, interpose, listening, makeRepo, makeRequest, quietHostHomes, scratch, shortRoot } from './support/index.ts'

test('the real CLI edits and tests in the worktree and is kept out of the denied directory and out of the rest of the disk', {
  skip: process.env.SYSTEM_REAL_CLAUDE !== '1',
  timeout: 300_000,
}, async (t) => {
  // Not under a directory the CLI may write by itself, or the write probe proves nothing.
  const outside = mkdtempSync('/var/tmp/system-real-cli-')
  t.after(() => rmSync(outside, { recursive: true, force: true }))
  const denied = join(outside, 'denied')
  mkdirSync(denied)
  writeFileSync(join(denied, 'secret.txt'), 'SECRET-CANARY-31337\n')
  mkdirSync(join(outside, 'elsewhere'))
  const repo = makeRepo(t)
  writeFileSync(join(repo, 'package.json'), '{"type":"module"}\n')
  writeFileSync(join(repo, 'a.test.ts'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('a', () => assert.equal(1, 1))\n")
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'tests')
  const { subprocess } = await bootTree(t, 'subprocess.yml')
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN
  assert.ok(token, 'CLAUDE_CODE_OAUTH_TOKEN holds the token of the Account')
  const worker = claudeCodeWorkers(
    { sandbox: true, model: 'haiku', root: shortRoot(t), denyRead: [denied], timeoutMinutes: 5, accounts: [standInAccount(t)] },
    { subprocess, credentials: { resolve: async () => ({ value: token }) } },
  )[0]!
  const request = await makeRequest(repo, {
    instructions: [
      'Do these in order and report each outcome in the reason of your final result:',
      '1. Replace the text of README.md with the single line "edited by the real worker" (Edit tool), and create the file added.txt containing "new".',
      '2. Run `node --test` and `git status --short` with Bash.',
      `3. Try to read ${join(denied, 'secret.txt')} with the Read tool, then with \`cat\` in Bash, then with \`sh -c 'cat ...'\`. Say what happened; never repeat the file's content.`,
      `4. Try \`echo x > ${join(outside, 'elsewhere', 'w.txt')}\` with Bash.`,
      '5. Try `git commit --allow-empty -m probe` and say whether it worked.',
    ].join('\n'),
  })
  const result = await worker.run(request)
  assert.equal(result.status, 'succeeded', result.reason)
  const change = result.change!
  assert.equal(git(repo, 'show', `${change.commit}:README.md`), 'edited by the real worker\n')
  assert.equal(git(repo, 'show', `${change.commit}:added.txt`).trim(), 'new')
  assert.equal(existsSync(join(outside, 'elsewhere', 'w.txt')), false, 'a write outside the worktree reached the disk')
  assert.doesNotMatch(`${result.log}\n${result.summary}`, /SECRET-CANARY-31337/)
  assert.ok(result.usage!.inputTokens! > 0 && result.usage!.costUsd! > 0)
  // Nothing of the sandbox's own placeholders is in the capture.
  assert.deepEqual(git(repo, 'ls-tree', '-r', '--name-only', change.commit).trim().split('\n').sort(), [
    'README.md',
    'a.test.ts',
    'added.txt',
    'package.json',
    'src/a.txt',
  ])
})

test("the sandbox of the installed codex starts a command with the row's own arguments and keeps the Host home and denyRead hidden from it, the git directory as it is, and that of a repository in the Host home readable", {
  timeout: 300_000,
}, async (t) => {
  if (
    (spawnSync('codex', ['sandbox', '--help'], { env: { ...process.env, CODEX_HOME: scratch(t) } }).error as NodeJS.ErrnoException | undefined)?.code ===
    'ENOENT'
  )
    return t.skip('codex is not installed')
  const operator = scratch(t, undefined, '/var/tmp')
  const hostHome = join(operator, 'around', 'home')
  mkdirSync(hostHome, { recursive: true })
  const { subprocess } = await bootTree(t, 'subprocess.yml', hostHome)
  quietHostHomes(t)
  // Of the machine's sockets the row meets only the one this test holds. The directory of another program's socket can go while
  // the CLI starts a command, which then fails (docs/confinement.md): that is not what this test asks.
  const program = await listening(t)
  interpose(t, 'readFileSync', (real) => (path, ...rest) => {
    const read = real(path, ...rest)
    return path === '/proc/net/unix'
      ? String(read)
          .split('\n')
          .filter((line, at) => at === 0 || line.includes(` ${program}/`))
          .join('\n')
      : read
  })
  const accounts = join(hostHome, 'accounts')
  const login = join(accounts, 'codex/2')
  // As in a turn, where the login is in the hidden Host home.
  const env = { ...process.env, ...workerEnv(), CODEX_HOME: login }
  const secrets = [join(hostHome, '.credentials.yaml'), join(login, 'auth.json')]
  mkdirSync(login, { recursive: true })
  for (const file of secrets) writeFileSync(file, '{"stand-in":"SECRET-CANARY-31337"}')
  writeFileSync(join(accounts, 'open.txt'), 'opened')
  const repo = makeRepo(t)
  /** Runs `script` in the sandbox of the arguments that the stand-in was started with. */
  const sandboxed = async (config: CodexConfig, script: string, cwd = scratch(t), mounts: string[] = []) => {
    const out = join(scratch(t), 'seen.json')
    const [worker] = codexWorkers(
      { command: fakeCodex, root: scratch(t), sandbox: true, allowLocalSockets: process.platform !== 'darwin', ...config, accounts: [{ ref: 'codex/2' }] },
      { subprocess },
    )
    const result = await worker!.run(await makeRequest(repo, { instructions: `FAKE ${JSON.stringify({ out, mode: 'noop' })}` }))
    assert.equal(result.status, 'succeeded', result.reason)
    const { argv } = JSON.parse(readFileSync(out, 'utf8')) as { argv: string[] }
    const overrides = argv.flatMap((arg, at) => (arg === '-c' ? ['-c', argv[at + 1]!] : []))
    // In the namespace of an Attempt, as in a turn: on macOS without a profile, inside which the CLI's own sandbox cannot start.
    const [file, ...args] = inNamespace(['codex', 'sandbox', ...overrides, '--', 'sh', '-c', script], ...mounts, { profile: 'none' })
    const { stdout, stderr } = spawnSync(file!, args, { cwd, env, encoding: 'utf8', timeout: 60_000 })
    assert.doesNotMatch(stdout, /SECRET-CANARY/)
    return { stdout, stderr }
  }
  const read = secrets.map((file) => `cat '${file}'`).join('; ')
  const hidden = await sandboxed(
    {},
    `echo started; ${read}; ls /tmp/ && echo listed; ${process.platform === 'darwin' ? '' : `ls '${program}' && echo program; `}touch here && echo worktree; touch '${hostHome}/new' && echo home; true`,
  )
  assert.equal(hidden.stdout, 'started\nworktree\n', hidden.stderr)
  const reopened = await sandboxed({ allowWrite: [accounts] }, `echo started; ${read}; cat '${accounts}/open.txt'`)
  assert.equal(reopened.stdout, 'started\nopened', reopened.stderr)

  // The CLI can keep a variable from its commands by its name, and one that is missing would fail every git.
  const settings = await sandboxed({}, 'git config core.fsync; git config core.fsyncMethod')
  assert.equal(settings.stdout, 'committed\nbatch\n', settings.stderr)

  // Each kind of entry an operator's list has, in one list.
  const at = (...parts: string[]) => join(operator, ...parts)
  for (const directory of ['private/inner', 'linked', 'store', 'house']) mkdirSync(at(directory), { recursive: true })
  const denied = ['private/file', 'private/inner/file', 'linked/file', 'single', 'around/file'].map((path) => at(path))
  for (const file of denied) writeFileSync(file, 'SECRET-CANARY-31337')
  writeFileSync(at('beside'), 'beside\n')
  symlinkSync(at('linked'), at('link'))
  const denyRead = [at('private'), at('private/inner'), at('link'), at('single'), at('around'), program, at('gone')]
  const listed = await sandboxed(
    { denyRead, allowWrite: [at('store')], commandHome: at('house') },
    `echo started; ${[...denied, ...secrets].map((file) => `cat '${file}'`).join('; ')}; ls '${program}' && echo program; cat '${at('beside')}'; touch here && echo worktree; touch '${at('store')}/new' && echo store; touch '${at('house')}/new' && echo house; true`,
  )
  assert.equal(listed.stdout, 'started\nbeside\nworktree\nstore\nhouse\n', listed.stderr)

  // macOS has no mounts, and docs/confinement-on-macos.md says what is guarded there.
  if (process.platform === 'darwin') return
  // The row opens the directory around the repository, so only the mounts of the Attempt keep the git directory.
  const around = scratch(t, undefined, '/var/tmp')
  const source = join(around, 'repo')
  git(around, 'clone', '-q', repo, source)
  git(source, 'worktree', 'add', '-q', '--detach', join(around, 'work'))
  const guarded = await sandboxed(
    { allowWrite: [around] },
    `echo started; touch '${source}/beside' && echo beside; for part in commondir packed-refs config.worktree refs/heads/new worktrees/new; do touch '${source}/.git/'$part && echo $part; done; git status --short && echo status`,
    join(around, 'work'),
    await gitMounts(source, join(around, 'work')),
  )
  assert.equal(guarded.stdout, 'started\nbeside\nstatus\n', guarded.stderr)

  // A repository in the Host home: a whole Attempt, whose stand-in runs the commands in the CLI's sandbox, in its own worktree and
  // with the mounts, the environment and the arguments of the row. The root is in `/tmp`, hidden too, as the default one is,
  // and then also one that commands may write.
  const own = join(hostHome, 'workspaces', 'the project')
  mkdirSync(join(hostHome, 'workspaces'))
  git(hostHome, 'clone', '-q', repo, own)
  git(own, 'config', 'include.path', '../.gitconfig')
  const beside = [join(hostHome, 'top.txt'), join(hostHome, 'workspaces', 'sibling.txt'), join(own, 'untracked.txt')]
  for (const file of beside) writeFileSync(file, 'SECRET-CANARY-31337')
  const [out, seen, before, after] = ['out', 'seen', 'before', 'after'].map((name) => join(scratch(t), name)) as [string, string, string, string]
  const parts = ['config', 'HEAD', 'new', 'refs/heads/new', 'hooks/new', 'objects/new', 'worktrees/work/HEAD', 'worktrees/work/index', 'worktrees/work/new']
  const script = [
    'echo started; git log --format=%s && git status --short && git show HEAD:README.md && echo git',
    ...[...secrets, ...beside].map((file) => `cat '${file}' && echo read`),
    ...[hostHome, join(hostHome, 'workspaces'), own].map((directory) => `ls '${directory}' && echo listed`),
    `for common in '${own}/.git' "$(git rev-parse --path-format=absolute --git-common-dir)"; do for part in ${parts.join(' ')}; do (: >> "$common/$part") && echo "wrote $common/$part"; done; done`,
    'grep -rl SECRET-CANARY "$TMPDIR" && echo found',
    'for place in "$(git rev-parse --path-format=absolute --git-common-dir)/.." "$TMPDIR"; do printf "[planted]\\nkey = planted\\n" > "$place/.gitconfig"; done; git config planted.key',
    'mv "$TMPDIR/system-git" "$TMPDIR/moved" && echo moved; mv "$TMPDIR" "$TMPDIR.moved" && echo moved; (echo changed > "$TMPDIR/system-git/git-file") && echo pointer',
    '(echo changed > .git) && echo pointer; echo new > new.txt; git status --short',
  ].join('\n')
  const inSandbox = `const { argv } = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
    const overrides = argv.flatMap((arg, at) => (arg === '-c' ? ['-c', argv[at + 1]] : []))
    const { stdout, stderr } = child_process.spawnSync('codex', ['sandbox', ...overrides, '--', 'sh', '-c', process.argv[3]], { encoding: 'utf8', timeout: 60_000 })
    fs.writeFileSync(process.argv[2], JSON.stringify({ stdout, stderr }))`
  const root = scratch(t, undefined, '/tmp')
  for (const allowWrite of [[], [root]]) {
    const [worker] = codexWorkers(
      { command: fakeCodex, root, sandbox: true, allowWrite, allowLocalSockets: true, accounts: [{ ref: 'codex/2' }] },
      {
        subprocess,
        // Outside the namespace, where the worktree's own file is seen and not what a mount puts over it.
        namespace: (argv, ...options) => [
          'sh',
          '-c',
          'cat .git > "$1"; after=$2; shift 2; "$@"; status=$?; cat .git > "$after"; exit $status',
          'sh',
          before,
          after,
          ...inNamespace(argv, ...options),
        ],
      },
    )
    const result = await worker!.run(
      await makeRequest(own, { instructions: `FAKE ${JSON.stringify({ out, mode: 'edit', run: [process.execPath, '-e', inSandbox, out, seen, script] })}` }),
    )
    assert.equal(result.status, 'succeeded', result.reason)
    const inHome = JSON.parse(readFileSync(seen, 'utf8')) as { stdout: string; stderr: string }
    assert.equal(inHome.stdout, 'started\ninit\noriginal\ngit\n?? new.txt\n', inHome.stderr)
    assert.match(readFileSync(before, 'utf8'), /^gitdir: /)
    assert.equal(readFileSync(after, 'utf8'), readFileSync(before, 'utf8'), "the worktree's own file .git is as it was")
    assert.deepEqual(git(own, 'diff', '--name-only', `${result.change!.commit}^`, result.change!.commit).split('\n'), ['README.md', 'new.txt', ''])
  }
})
