/**
 * `install.sh`, piped to bash on a scratch HOME against a scratch origin of fake releases, whose `update` is the real
 * one. The programs that would touch the machine or the network are stand-ins first on PATH and record their calls, and
 * the script runs in a session of its own, so it has no terminal.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { launcherText } from '../src/release.ts'
import { commit, git } from './fixtures/origin.ts'

const root = resolve(import.meta.dirname, '..', '..', '..')
const script = readFileSync(join(root, 'install.sh'), 'utf8')
const fixtures = resolve(import.meta.dirname, 'fixtures', 'bin')
const NODE_VERSION = /NODE_VERSION=(\S+)/.exec(script)![1]!

/** A scratch HOME whose git reads the repository's URL from a scratch origin; `node` puts a Node where the script looks. */
function machine(t: TestContext, { node = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-install-')))
  const user = join(dir, 'user')
  const home = join(user, '.system')
  const origin = join(dir, 'origin')
  const bin = join(dir, 'bin')
  const calls = join(dir, 'calls.log')
  for (const path of [user, origin, bin]) mkdirSync(path)
  git(origin, 'init', '--quiet', '--initial-branch=main')
  const first = commit(origin)
  writeFileSync(join(user, '.gitconfig'), `[url "file://${origin}"]\n\tinsteadOf = https://github.com/tsuuanmi/System.git\n`)
  if (node) {
    mkdirSync(join(home, 'node', `v${NODE_VERSION}`, 'bin'), { recursive: true })
    symlinkSync(process.execPath, join(home, 'node', `v${NODE_VERSION}`, 'bin', 'node'))
  }
  const standIn = (name: string, body = '') => {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  standIn('systemctl', `case "$*" in --version) echo 'systemd 245 (245.4)' ;; '--user show-environment') ;; *) exec '${fixtures}/systemctl' "$@" ;; esac`)
  for (const name of ['systemd-analyze', 'sudo', 'bwrap']) standIn(name)
  // Grants linger, and says so when asked.
  standIn('loginctl', `[ "$1" != show-user ] || echo yes`)
  // Delivers these bytes in place of the file asked for.
  standIn('curl', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo "other bytes" > "$2"; shift; done')
  const src = resolve(import.meta.dirname, '..', 'src')
  const env: Record<string, string> = {
    HOME: user,
    PATH: `${bin}:${fixtures}:/usr/bin:/bin`,
    FAKE_SOCKET_MODULE: resolve(src, '..', '..', 'api', 'src', 'socket.ts'),
    FAKE_HOST_SRC: src,
  }
  t.after(() => {
    try {
      process.kill(Number(readFileSync(join(home, 'host.pid'), 'utf8')), 'SIGKILL')
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, user, home, origin, bin, first, env, standIn, called: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '') }
}

type Machine = ReturnType<typeof machine>

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

/** `bash -s -- <args> < install.sh`, detached from any terminal. */
function install(m: Machine, args: string[] = [], text = script): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn('/bin/bash', ['-s', '--', ...args], { env: m.env, cwd: m.dir, detached: true, timeout: 200_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  child.stdin.end(text)
  return new Promise((done) => child.on('close', (status) => done({ status, stdout, stderr })))
}

/** Every path below `dir`, with what it is. */
const tree = (dir: string): string[] =>
  readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name)
    const stat = lstatSync(path)
    if (stat.isDirectory()) return [`${path}/`, ...tree(path)]
    return [`${path} ${stat.isSymbolicLink() ? readlinkSync(path) : readFileSync(path, 'utf8')}`]
  })

/** What the script says, and the command it names, while the user's linger is off. */
const stops = `The Host stops when you log out until this has been run: sudo loginctl enable-linger ${userInfo().username}\n`
const asked = /this needs these commands/

const unitFile = (m: Machine) => join(m.user, '.config', 'systemd', 'user', 'system-host.service')
const current = (m: Machine) => readlinkSync(join(m.home, 'current'))
const installs = (m: Machine) => readFileSync(join(m.home, 'corepack.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))

test('one command installs a serving Host; run again it downloads, updates and restarts nothing, and leaves a stopped Host stopped', { timeout: 300_000 }, async (t) => {
  const m = machine(t)
  const run = await install(m)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  const unit = readFileSync(unitFile(m), 'utf8')
  assert.match(unit, /ExecStart=.*" serve\n/)
  assert.match(unit, new RegExp(`Environment="PATH=.*:${m.user}/\\.local/bin[:"]`))
  assert.match(m.called(), /loginctl .*enable-linger.*\nsystemctl --user daemon-reload\nsystemctl --user enable --now system-host\n/)
  assert.equal(readlinkSync(join(m.user, '.local', 'bin', 'system')), join(m.home, 'bin', 'system'))
  for (const left of [/claude/i, /gh auth login/, /#add-an-account/, /#add-a-project/, /#connect-a-coordinator/, /#back-up-every-day/, /\.local\/bin.*PATH/, /time zone/i]) assert.match(run.stdout, left)
  const [clone, release] = installs(m)
  assert.deepEqual(clone.args, ['pnpm', 'install', '--frozen-lockfile', '--prod'])
  assert.equal(release.cwd, join(m.home, 'releases', m.first))
  assert.equal(existsSync(clone.cwd), false, 'the temporary clone is removed')
  assert.doesNotMatch(run.stderr, asked)
  assert.doesNotMatch(run.stdout, /log out/)

  writeFileSync(unitFile(m), `${unit}# the person's line\n`)
  const served = readFileSync(join(m.home, 'host.pid'), 'utf8')
  commit(m.origin)
  // The install is complete and its launcher names its own Node: there is nothing to fetch.
  rmSync(join(m.home, 'node'), { recursive: true })
  writeFileSync(join(m.home, 'bin', 'system'), launcherText(m.home, process.execPath))
  const again = await install(m)
  assert.equal(again.status, 0, again.stderr)
  assert.doesNotMatch(again.stderr, asked)
  assert.doesNotMatch(again.stdout, /log out/)
  assert.doesNotMatch(m.called(), /^curl/m)
  assert.equal(existsSync(join(m.home, 'node')), false)
  assert.equal(current(m), `releases/${m.first}`)
  assert.equal(readFileSync(unitFile(m), 'utf8'), `${unit}# the person's line\n`)
  assert.doesNotMatch(m.called(), /systemctl .*(restart|stop)/)
  assert.equal(readFileSync(join(m.home, 'host.pid'), 'utf8'), served)

  // Its operator stopped it, as on a machine the Host was moved away from.
  process.kill(Number(served), 'SIGTERM')
  while (alive(Number(served))) await new Promise((done) => setTimeout(done, 50))
  const before = m.called().length
  const stopped = await install(m)
  assert.equal(stopped.status, 1, stopped.stderr)
  assert.match(stopped.stderr, /does not answer[^]*systemctl --user enable --now system-host[^]*moved to another machine/)
  assert.doesNotMatch(m.called().slice(before), /systemctl .*(enable|start|daemon-reload)|^loginctl/m)
  assert.equal(readFileSync(join(m.home, 'host.pid'), 'utf8'), served)

  // systemd is still starting it, as just after a login: it answers only after the script has asked. Linger is off.
  m.standIn('systemctl', `case "$*" in --version) echo 'systemd 245 (245.4)' ;; '--user show-environment') ;; '--user is-active'*) exec '${fixtures}/systemctl' --user enable --now system-host ;; *) exec '${fixtures}/systemctl' "$@" ;; esac`)
  m.standIn('loginctl', `[ "$1" != show-user ] || echo no`)
  const starting = await install(m)
  assert.equal(starting.status, 0, starting.stderr)
  assert.ok(starting.stdout.includes(stops), starting.stdout)
  assert.doesNotMatch(starting.stderr, asked)
  assert.doesNotMatch(m.called(), /^sudo/m)
})

test('a run after one that ended between the release and the unit finishes without a second update', { timeout: 300_000 }, async (t) => {
  const m = machine(t)
  writeFileSync(join(m.home, 'no-unit'), '')
  commit(m.origin)
  const ended = await install(m, ['--to', m.first])
  assert.notEqual(ended.status, 0)
  assert.equal(current(m), `releases/${m.first}`)
  assert.equal(existsSync(unitFile(m)), false)

  rmSync(join(m.home, 'no-unit'))
  const resumed = await install(m)
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  assert.equal(installs(m).length, 2, 'the clone and the one release')
  assert.ok(existsSync(unitFile(m)))
})

test('Darwin, root and a store without an install are refused, and HOME stays as it was', async (t) => {
  const cases: [RegExp, (m: Machine) => void][] = [
    [/^(?![^]*virtual)[^]*macOS.*not supported yet/, (m) => m.standIn('uname', '[ "$1" = -s ] && echo Darwin || echo arm64')],
    [/root/, (m) => m.standIn('id', 'echo 0')],
    [/state\.sqlite.*setup\.md/, (m) => (mkdirSync(m.home, { recursive: true }), writeFileSync(join(m.home, 'state.sqlite'), 'store'))],
  ]
  for (const [reason, arrange] of cases) {
    const m = machine(t, { node: false })
    arrange(m)
    const before = tree(m.user)
    const run = await install(m)
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, reason)
    assert.deepEqual(tree(m.user), before)
  }
})

test('a Node whose checksum differs is not unpacked', async (t) => {
  const m = machine(t, { node: false })
  const run = await install(m)
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /checksum.*differs/)
  assert.match(m.called(), new RegExp(`curl .*https://nodejs\\.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-`))
  assert.deepEqual(readdirSync(join(m.home, 'node')), [])
})

test('without a terminal the sudo commands are printed and not run', async (t) => {
  // A bubblewrap that fails where AppArmor restricts user namespaces.
  const failing = machine(t)
  failing.standIn('bwrap', 'exit 1')
  failing.standIn('cat', '[ "$1" = /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && echo 1 || exec /bin/cat "$@"')
  const run = await install(failing)
  assert.equal(run.status, 1, run.stderr)
  assert.ok(run.stderr.includes(`  printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null\n  sudo apparmor_parser -r /etc/apparmor.d/system-bwrap\n`), run.stderr)
  assert.match(run.stderr, /this command again/)
  assert.doesNotMatch(failing.called(), /^sudo/m)

  // Neither git nor bubblewrap: PATH holds only what the checks need.
  const bare = machine(t)
  rmSync(join(bare.bin, 'bwrap'))
  for (const name of ['uname', 'id', 'getconf', 'tar', 'xz', 'cat']) symlinkSync(`/usr/bin/${name}`, join(bare.bin, name))
  bare.standIn('apt-get')
  bare.env.PATH = bare.bin
  const missing = await install(bare)
  assert.equal(missing.status, 1, missing.stderr)
  assert.ok(missing.stderr.includes('  sudo apt-get update\n  sudo apt-get install -y git bubblewrap\n'), missing.stderr)
  assert.doesNotMatch(bare.called(), /^(sudo|apt-get)/m)

  // A refused linger is the one command whose answer may be no: the install goes on.
  const refused = machine(t)
  refused.standIn('loginctl', 'case "$*" in *enable-linger*) echo "Could not enable linger: Access denied" >&2; exit 1 ;; *) echo no ;; esac')
  const lingering = await install(refused)
  assert.equal(lingering.status, 0, lingering.stderr)
  assert.ok(lingering.stderr.includes(`  sudo loginctl enable-linger ${userInfo().username}\n`), lingering.stderr)
  assert.doesNotMatch(refused.called(), /^sudo/m)
  const [before] = lingering.stdout.split('What is left for you')
  assert.ok(before!.includes(stops), lingering.stdout)
})

test('a script cut before its last line changes and calls nothing', async (t) => {
  const m = machine(t, { node: false })
  const before = tree(m.user)
  const run = await install(m, [], script.trimEnd().split('\n').slice(0, -1).join('\n') + '\n')
  assert.equal(run.stdout + m.called(), '')
  assert.deepEqual(tree(m.user), before)
})
