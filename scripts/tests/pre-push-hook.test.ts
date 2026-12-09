/** The tests of scripts/hooks/pre-push: it runs the fast checks against origin/dev and never changes the operator's repository. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, after, before, test } from 'node:test'

// Items ckt-4, ckt-11: the hook runs scripts/unit-affected.ts against origin/dev (the selection itself is tests/unit-affected.test.ts). Item rb-2: scripts/hooks/pre-push refuses a push to dev while a fast check fails, and ignores other refs.
describe('the hook runs the checks', () => {
  const hook = resolve('scripts/hooks/pre-push')
  let root: string
  let repo: string
  let env: NodeJS.ProcessEnv

  const sh = (cwd: string, cmd: string, args: string[], e = env) => spawnSync(cmd, args, { cwd, env: e, encoding: 'utf8' })

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'pre-push-'))
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const stub = (dir: string, name: string, body: string) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(dir, name), 0o755)
    }
    // Stand-ins for the four checks; FAIL names the one that fails.
    const check = 'case "$*" in *"$FAIL"*) [ -n "$FAIL" ] && exit 1;; esac\nexit 0'
    stub(bin, 'python3', check)
    // The shell's `node` is first on PATH and is Node 22: it fails every check; only the Node finder runs, on the real Node.
    stub(bin, 'node', `case "$1" in *node-bin.ts) exec "${process.execPath}" "$@";; esac\necho "needs Node >=99; this is v22.23.4" >&2\nexit 1`)
    // The repository's Node, as the finder finds it under HOME's nvm layout.
    const home = join(root, 'home')
    const nodeDir = join(home, '.nvm', 'versions', 'node', 'v99.0.0', 'bin')
    // The unit and lint selectors: record their arguments (Item ckt-11); FAIL=unit-affected or FAIL=lint-affected fails that one.
    stub(
      nodeDir,
      'node',
      `case "$1" in *check-status.ts) echo "check-status base=$SYSTEM_CHECK_BASE" >> "$UNITLOG";; esac\ncase "$1" in *unit-affected.ts|*lint-affected.ts) echo "$*" >> "$UNITLOG"; case "$1" in *"/$FAIL.ts") [ -n "$FAIL" ] && exit 1;; esac; exit 0;; esac\n${check}`,
    )
    stub(nodeDir, 'corepack', check) // corepack is run beside the chosen Node, not from PATH (Item ns-2)
    const remote = join(root, 'remote.git')
    // `origin` must not be a local path (the hook skips those, Escaped defect 01d80c6a): an ssh URL, reached through a stand-in that runs the command on the bare repository.
    writeFileSync(
      join(root, 'ssh.mjs'),
      `import { spawnSync } from 'node:child_process'\nconst command = process.argv.at(-1).replace(/'[^']*'/, () => "'${remote}'")\nprocess.exit(spawnSync('/bin/sh', ['-c', command], { stdio: 'inherit' }).status ?? 1)\n`,
    )
    env = {
      ...process.env,
      HOME: home,
      NVM_DIR: join(home, '.nvm'),
      PATH: `${bin}:${process.env.PATH}`,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      GIT_SSH_COMMAND: `${process.execPath} ${join(root, 'ssh.mjs')}`,
      GIT_SSH_VARIANT: 'simple',
    }
    repo = join(root, 'repo')
    mkdirSync(repo)
    sh(root, 'git', ['init', '--quiet', '--bare', remote])
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ engines: { node: '>=99' } }))
    sh(repo, 'git', ['init', '--quiet', '-b', 'main'])
    sh(repo, 'git', ['remote', 'add', 'origin', 'git@github.com:o/r.git'])
    sh(repo, 'git', ['config', 'core.hooksPath', dirname(hook)])
    sh(repo, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'c'])
  })
  after(() => rmSync(root, { recursive: true, force: true }))

  const push = (ref: string, fail = '', extra: string[] = []) => sh(repo, 'git', ['push', ...extra, 'origin', `HEAD:refs/heads/${ref}`], { ...env, FAIL: fail })

  test('a push to dev with a failing check is refused, naming the check', () => {
    const r = push('dev', 'typecheck')
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /refusing the push to dev: 'corepack pnpm typecheck' failed/)
    assert.match(r.stderr, /--no-verify/)
    assert.notEqual(sh(repo, 'git', ['ls-remote', '--exit-code', join(root, 'remote.git'), 'refs/heads/dev']).status, 0)
  })

  test('a push to dev passes when the checks pass', () => {
    assert.equal(push('dev').status, 0)
  })

  test('a push to another ref passes even when a check fails', () => {
    assert.equal(push('topic', 'test').status, 0)
  })

  test('--no-verify bypasses the hook', () => {
    assert.equal(push('dev', 'test', ['--no-verify', '--force']).status, 0)
  })

  test('no installed Node satisfying engines.node refuses the push, with the reason', () => {
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ engines: { node: '>=98 <99' } }))
    sh(repo, 'git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'd']) // a new commit: an unchanged dev would not run the hook
    try {
      const r = push('dev')
      assert.notEqual(r.status, 0)
      assert.match(r.stderr, /no installed Node satisfies engines.node/)
      assert.match(r.stderr, /refusing the push to dev: no suitable Node/)
    } finally {
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ engines: { node: '>=99' } }))
    }
  })

  // Item ckt-11: the hook runs `unit-affected.ts --base origin/dev --head <pushed commit>` once, and a failure refuses the push naming it.
  const unitLog = () => {
    try {
      return readFileSync(join(root, 'units.log'), 'utf8').split('\n').filter(Boolean)
    } catch {
      return []
    }
  }
  const pushUnits = (fail = '') => {
    rmSync(join(root, 'units.log'), { force: true })
    sh(
      repo,
      'git',
      ['commit', '--quiet', '--allow-empty', '-m', 'u'].flatMap((a, i) => (i === 0 ? ['-c', 'user.name=t', '-c', 'user.email=t@t', a] : [a])),
    )
    return sh(repo, 'git', ['push', '--force', 'origin', 'HEAD:refs/heads/dev'], { ...env, UNITLOG: join(root, 'units.log'), FAIL: fail })
  }

  test('a push to dev runs the affected unit tests and lint once each, against origin/dev and the pushed commit', () => {
    const r = pushUnits()
    assert.equal(r.status, 0, r.stderr)
    const head = sh(repo, 'git', ['rev-parse', 'HEAD']).stdout.trim()
    assert.equal(unitLog().length, 3)
    // Item cistatus-1: the STATUS.md check gets the base, so the Anchor rule runs on the push.
    assert.equal(unitLog()[0], 'check-status base=origin/dev')
    assert.match(unitLog()[1]!, new RegExp(`unit-affected\\.ts --base origin/dev --head ${head}$`))
    // A hand push skips the pull_request tier, where the `lint` check runs.
    assert.match(unitLog()[2]!, new RegExp(`lint-affected\\.ts --base origin/dev --head ${head}$`))
  })

  test('a failing lint refuses the push, naming it', () => {
    const r = pushUnits('lint-affected')
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /refusing the push to dev: 'lint-affected' failed/)
  })

  test('a failing format check (biome.json) refuses the push, naming it', () => {
    const r = pushUnits('format:check')
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /refusing the push to dev: 'corepack pnpm format:check' failed/)
    assert.match(r.stderr, /--no-verify/)
  })

  test('a push to another ref runs no unit test', () => {
    rmSync(join(root, 'units.log'), { force: true })
    assert.equal(push('topic').status, 0)
    assert.deepEqual(unitLog(), [])
  })

  test('a failing unit run refuses the push, naming it', () => {
    const r = pushUnits('unit-affected')
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /refusing the push to dev: 'unit-affected' failed/)
  })
})

// Escaped defect 01d80c6a (against rb-2): the pre-push hook must never change the operator's repository.
describe('the hook never changes the operator repository', () => {
  let root: string
  let main: string
  let tree: string
  let remote: string
  let env: NodeJS.ProcessEnv

  const run = (cwd: string, cmd: string, args: string[], e: NodeJS.ProcessEnv = env, input?: string) =>
    spawnSync(cmd, args, { cwd, env: e, input, encoding: 'utf8' })
  const git = (cwd: string, ...args: string[]) => run(cwd, 'git', args)
  const stub = (dir: string, name: string, body: string) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  const bare = (cwd: string) => git(cwd, 'config', '--bool', '--get', 'core.bare').stdout.trim()

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'pre-push-scope-'))
    // A copy of the hook and its Node finder, so core.hooksPath can point at the copy.
    mkdirSync(join(root, 'scripts', 'hooks'), { recursive: true })
    copyFileSync(resolve('scripts/hooks/pre-push'), join(root, 'scripts', 'hooks', 'pre-push'))
    chmodSync(join(root, 'scripts', 'hooks', 'pre-push'), 0o755)
    copyFileSync(resolve('scripts/node-bin.ts'), join(root, 'scripts', 'node-bin.ts'))
    symlinkSync(resolve('packages'), join(root, 'packages')) // what node-bin.ts imports
    const bin = join(root, 'bin')
    stub(bin, 'python3', 'exit 0')
    stub(bin, 'node', `case "$1" in *node-bin.ts) exec "${process.execPath}" "$@";; esac\nexit 1`)
    const home = join(root, 'home')
    const nodeDir = join(home, '.nvm', 'versions', 'node', 'v99.0.0', 'bin')
    // `unit-affected.ts` is the test command here: it runs `git init --bare` in a scratch directory with the inherited environment, as a test did.
    stub(
      nodeDir,
      'node',
      `case "$1" in *unit-affected.ts) echo ran >> "${join(root, 'test-ran')}"; mkdir -p "${join(root, 'scratch.git')}"; (cd "${join(root, 'scratch.git')}" && git init --quiet --bare);; esac\nexit 0`,
    )
    stub(nodeDir, 'corepack', 'exit 0')
    env = {
      ...process.env,
      HOME: home,
      NVM_DIR: join(home, '.nvm'),
      PATH: `${bin}:${process.env.PATH}`,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
    }
    for (const key of Object.keys(env)) if (key.startsWith('GIT_') && !key.startsWith('GIT_CONFIG_')) delete env[key]
    remote = join(root, 'remote.git')
    main = join(root, 'main')
    tree = join(root, 'tree')
    mkdirSync(main)
    git(root, 'init', '--quiet', '--bare', remote)
    writeFileSync(join(main, 'package.json'), JSON.stringify({ engines: { node: '>=99' } }))
    git(main, 'init', '--quiet', '-b', 'main')
    git(main, 'remote', 'add', 'origin', remote)
    git(main, 'config', 'core.hooksPath', join(root, 'scripts', 'hooks'))
    git(main, 'add', 'package.json')
    git(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'c')
    git(main, 'branch', 'dev')
    git(main, 'worktree', 'add', '--quiet', '-b', 'attempt', tree)
  })
  after(() => rmSync(root, { recursive: true, force: true }))

  const ran = () => {
    try {
      return readFileSync(join(root, 'test-ran'), 'utf8').length > 0
    } catch {
      return false
    }
  }
  const reset = () => {
    rmSync(join(root, 'test-ran'), { force: true })
    rmSync(join(root, 'scratch.git'), { recursive: true, force: true })
  }

  test('a push of dev from a linked worktree to a local bare repository leaves the main repository non-bare', () => {
    reset()
    const r = git(tree, 'push', '--force', remote, 'HEAD:refs/heads/dev')
    assert.equal(r.status, 0, r.stderr)
    assert.notEqual(bare(main), 'true')
    assert.equal(git(main, 'rev-parse', '--is-bare-repository').stdout.trim(), 'false')
  })

  test('the hook scrubs inherited GIT_* variables before a check runs (a real origin)', () => {
    reset()
    const gitDir = git(tree, 'rev-parse', '--absolute-git-dir').stdout.trim()
    const r = run(
      tree,
      join(root, 'scripts', 'hooks', 'pre-push'),
      ['origin', 'git@github.com:o/r.git'],
      { ...env, GIT_DIR: gitDir, GIT_WORK_TREE: tree, GIT_INDEX_FILE: join(gitDir, 'index'), GIT_PREFIX: '' },
      'refs/heads/dev abc refs/heads/dev def\n',
    )
    assert.equal(r.status, 0, r.stderr)
    assert.equal(ran(), true, 'the checks run for the real origin')
    assert.notEqual(bare(main), 'true')
    assert.equal(bare(tree), 'false')
  })

  test('the hook does nothing for another remote name or a path or file URL', () => {
    const line = 'refs/heads/dev abc refs/heads/dev def\n'
    const hook = join(root, 'scripts', 'hooks', 'pre-push')
    for (const args of [
      ['upstream', 'git@github.com:o/r.git'],
      ['origin', remote],
      ['origin', `file://${remote}`],
      ['origin', '../remote.git'],
    ]) {
      reset()
      const r = run(tree, hook, args, env, line)
      assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
      assert.equal(ran(), false, `${args.join(' ')} ran a check`)
    }
  })

  test('the upgrade rehearsal pushes with hooks off', () => {
    const source = readFileSync(resolve('packages/install/bin/upgrade-rehearsal.mjs'), 'utf8')
    const pushes = source.split('\n').filter((line) => /git\('push'|'push'/.test(line))
    assert.ok(pushes.length >= 2)
    for (const line of pushes) assert.match(line, /core\.hooksPath=\/dev\/null|--no-verify/, line)
  })
})
