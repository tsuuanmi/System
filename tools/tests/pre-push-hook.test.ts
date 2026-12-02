/** Items ckt-4, ckt-11: the hook runs tools/unit-affected.ts against origin/dev (the selection itself is tests/unit-affected.test.ts). Item rb-2: tools/hooks/pre-push refuses a push to dev while a fast check fails, and ignores other refs. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'

const hook = resolve('tools/hooks/pre-push')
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
  stub(nodeDir, 'node', `case "$1" in *unit-affected.ts|*lint-affected.ts) echo "$*" >> "$UNITLOG"; case "$1" in *"/$FAIL.ts") [ -n "$FAIL" ] && exit 1;; esac; exit 0;; esac\n${check}`)
  stub(nodeDir, 'corepack', check) // corepack is run beside the chosen Node, not from PATH (Item ns-2)
  const remote = join(root, 'remote.git')
  // `origin` must not be a local path (the hook skips those, Escaped defect 01d80c6a): an ssh URL, reached through a stand-in that runs the command on the bare repository.
  writeFileSync(join(root, 'ssh.mjs'), `import { spawnSync } from 'node:child_process'\nconst command = process.argv.at(-1).replace(/'[^']*'/, () => "'${remote}'")\nprocess.exit(spawnSync('/bin/sh', ['-c', command], { stdio: 'inherit' }).status ?? 1)\n`)
  env = { ...process.env, HOME: home, NVM_DIR: join(home, '.nvm'), PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_SSH_COMMAND: `${process.execPath} ${join(root, 'ssh.mjs')}`, GIT_SSH_VARIANT: 'simple' }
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
const unitLog = () => { try { return readFileSync(join(root, 'units.log'), 'utf8').split('\n').filter(Boolean) } catch { return [] } }
const pushUnits = (fail = '') => {
  rmSync(join(root, 'units.log'), { force: true })
  sh(repo, 'git', ['commit', '--quiet', '--allow-empty', '-m', 'u'].flatMap((a, i) => (i === 0 ? ['-c', 'user.name=t', '-c', 'user.email=t@t', a] : [a])))
  return sh(repo, 'git', ['push', '--force', 'origin', 'HEAD:refs/heads/dev'], { ...env, UNITLOG: join(root, 'units.log'), FAIL: fail })
}

test('a push to dev runs the affected unit tests and lint once each, against origin/dev and the pushed commit', () => {
  const r = pushUnits()
  assert.equal(r.status, 0, r.stderr)
  const head = sh(repo, 'git', ['rev-parse', 'HEAD']).stdout.trim()
  assert.equal(unitLog().length, 2)
  assert.match(unitLog()[0]!, new RegExp(`unit-affected\\.ts --base origin/dev --head ${head}$`))
  // A hand push skips the pull_request tier, where the `lint` check runs.
  assert.match(unitLog()[1]!, new RegExp(`lint-affected\\.ts --base origin/dev --head ${head}$`))
})

test('a failing lint refuses the push, naming it', () => {
  const r = pushUnits('lint-affected')
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /refusing the push to dev: 'lint-affected' failed/)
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
