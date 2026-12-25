/**
 * `install.sh`, piped to bash on a scratch HOME against a scratch origin of fake releases, whose `update` is the real
 * one. The programs that would touch the machine or the network are stand-ins first on PATH and record their calls, and
 * the script runs in a session of its own, so it has no terminal unless a test gives it a pseudo-terminal.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { launcherText } from '../src/release.ts'
import { commit, git } from './fixtures/origin.ts'

const root = resolve(import.meta.dirname, '..', '..', '..')
const script = readFileSync(join(root, 'install.sh'), 'utf8')
const fixtures = resolve(import.meta.dirname, 'fixtures', 'bin')
const NODE_VERSION = /NODE_VERSION=(\S+)/.exec(script)![1]!

/**
 * A scratch HOME whose git reads the repository's URL from a scratch origin; `node` puts a Node where the script looks,
 * and `at` names a SYSTEM_HOME other than the default `~/.system`.
 */
function machine(t: TestContext, { node = true, at = '' } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-install-')))
  const user = join(dir, 'user')
  const home = at ? join(dir, at) : join(user, '.system')
  const origin = join(dir, 'origin')
  const bin = join(dir, 'bin')
  const calls = join(dir, 'calls.log')
  // An update removes old trials from the temporary directory, so each test has its own.
  const tmp = join(dir, 'tmp')
  for (const path of [user, origin, bin, tmp]) mkdirSync(path)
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
  // Knows no unit of its own: `cat` finds none unless a test says otherwise.
  const systemctl = (cases = '') => standIn('systemctl', `case "$*" in ${cases} --version) echo 'systemd 245 (245.4)' ;; '--user show-environment') ;; '--user cat system-host') exit 1 ;; *) exec '${fixtures}/systemctl' "$@" ;; esac`)
  systemctl()
  for (const name of ['systemd-analyze', 'sudo', 'bwrap']) standIn(name)
  // Grants linger, and says so when asked.
  standIn('loginctl', `[ "$1" != show-user ] || echo yes`)
  // Delivers these bytes in place of the file asked for.
  standIn('curl', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo "other bytes" > "$2"; shift; done')
  const src = resolve(import.meta.dirname, '..', 'src')
  const env: Record<string, string> = {
    HOME: user,
    TMPDIR: tmp,
    PATH: `${bin}:${fixtures}:/usr/bin:/bin`,
    FAKE_SOCKET_MODULE: resolve(src, '..', '..', 'api', 'src', 'socket.ts'),
    FAKE_HOST_SRC: src,
    ...(at ? { SYSTEM_HOME: home } : {}),
  }
  t.after(() => {
    try {
      process.kill(Number(readFileSync(join(home, 'host.pid'), 'utf8')), 'SIGKILL')
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { dir, user, home, origin, bin, first, env, standIn, systemctl, called: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '') }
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

/** The script piped to bash on a pseudo-terminal (`script` of util-linux), where `answer` is typed at its question. */
function onTerminal(m: Machine, answer: string, text = script): Promise<{ status: number | null; output: string }> {
  const file = join(m.dir, 'install.sh')
  writeFileSync(file, text)
  const child = spawn('/usr/bin/script', ['-qec', `/bin/bash -s < '${file}'`, '/dev/null'], { env: { ...m.env, SHELL: '/bin/sh' }, cwd: m.dir, timeout: 60_000, killSignal: 'SIGKILL' })
  let output = ''
  let answered = false
  child.stdout.on('data', (chunk) => {
    output += chunk
    if (!answered && output.includes('[y/N] ')) answered = child.stdin.write(`${answer}\n`) || true
  })
  return new Promise((done) => child.on('close', (status) => done({ status, output })))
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
const launcher = (m: Machine) => join(m.home, 'bin', 'system')
const link = (m: Machine) => join(m.user, '.local', 'bin', 'system')
/** What the script says of a Host that was moved to another machine. */
const moved = /moved to another machine: two Hosts would then run on copies of one store/
/** What the script asks of systemd or loginctl that would start a Host or keep it running. */
const starts = /systemctl .*(enable|start|daemon-reload)|^loginctl/m
const current = (m: Machine) => readlinkSync(join(m.home, 'current'))
const installs = (m: Machine) => readFileSync(join(m.home, 'corepack.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))

test('one command installs a serving Host; run again it downloads, updates and restarts nothing, and leaves a stopped Host stopped', { timeout: 300_000 }, async (t) => {
  const m = machine(t)
  // Says so if the unit file is there at the moment linger is asked for.
  m.standIn('loginctl', `case "$*" in *show-user*) echo yes ;; *enable-linger*) [ ! -e '${unitFile(m)}' ] || echo 'unit before linger' >&2 ;; esac`)
  // The directory of the units is there and open to the group, and so would be what the script makes.
  // The machine's Node is too old for the commands of the guide.
  m.standIn('node', 'echo v18.20.4')
  const units = join(m.user, '.config', 'systemd', 'user')
  mkdirSync(units, { recursive: true })
  chmodSync(units, 0o775)
  const run = await install(m, [], `umask 002\n${script}`)
  assert.equal(run.status, 0, run.stderr)
  for (const path of [units, unitFile(m)]) assert.equal(statSync(path).mode & 0o022, 0, `${path} is not writable by the group`)
  assert.doesNotMatch(run.stderr, /unit before linger/)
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
  assert.ok(run.stdout.includes(`export PATH=${join(m.home, 'node', `v${NODE_VERSION}`, 'bin')}:"$PATH"\n`), run.stdout)
  assert.doesNotMatch(run.stderr, asked)
  assert.match(run.stderr, /linger is on for .*log out/)
  assert.doesNotMatch(run.stdout, /log out/)

  writeFileSync(unitFile(m), `${unit}# the person's line\n`)
  const served = readFileSync(join(m.home, 'host.pid'), 'utf8')
  const newer = commit(m.origin)
  // The install is complete and its launcher names its own Node: there is nothing to fetch.
  rmSync(join(m.home, 'node'), { recursive: true })
  writeFileSync(join(m.home, 'bin', 'system'), launcherText(m.home, process.execPath))
  m.standIn('node', `exec '${process.execPath}' "$@"`)
  const again = await install(m, ['--to', newer])
  assert.doesNotMatch(again.stdout, /put this Node first/)
  assert.equal(again.status, 0, again.stderr)
  assert.ok(again.stderr.includes(`--to ${newer} is ignored: to move this install, run system update --to ${newer}\n`), again.stderr)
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

  // It crashed, and systemd is in the pause before it starts it again. The script's wait is cut to 2 seconds.
  const hasty = script.replace('SECONDS + 60', 'SECONDS + 2')
  assert.notEqual(hasty, script)
  m.systemctl(`'--user is-active system-host') echo activating; exit 3 ;;`)
  const asking = m.called().length
  const pause = await install(m, [], hasty)
  assert.equal(pause.status, 1, pause.stderr)
  assert.doesNotMatch(pause.stderr, /enable --now|To start it/)
  assert.ok(pause.stderr.endsWith(` after a minute: journalctl --user -u system-host has the reason of a crash.
While systemctl --user is-active system-host prints active or activating, systemd starts a crashed Host again by itself: start nothing, wait and ask again: ${launcher(m)} host status\n`), pause.stderr)
  assert.doesNotMatch(m.called().slice(asking), /systemctl .*(enable|start|daemon-reload)/)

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
  // A release whose `unit` ends well on a full disk leaves part of the text: it is not put in place, and nothing is started.
  const whole = readFileSync(launcher(m), 'utf8')
  writeFileSync(launcher(m), whole.replace('\n', "\n[ \"$1\" != unit ] || { printf '[Unit]\\nDescription=System Host\\n'; exit 0; }\n"))
  const starting = m.called().length
  const cut = await install(m)
  assert.equal(cut.status, 1, cut.stderr)
  assert.ok(cut.stderr.includes(`the unit could not be written whole, so ${unitFile(m)} was not made and nothing was started: free space on the disk`), cut.stderr)
  assert.deepEqual(readdirSync(join(unitFile(m), '..')), [])
  assert.doesNotMatch(m.called().slice(starting), /systemctl .*(enable|start|daemon-reload)/)

  // With a store the home has served before, as after its unit was removed: nothing is written or started.
  writeFileSync(join(m.home, 'state.sqlite'), 'store')
  const before = m.called().length
  const served = await install(m)
  assert.equal(served.status, 1, served.stderr)
  assert.match(served.stderr, /has served before[^]*bin\/system unit > /)
  for (const command of [/mkdir -p .*\.config\/systemd\/user\n/, /chmod go-w .*\.config\/systemd\/user .*system-host\.service\n/, /systemctl --user daemon-reload\n/, /systemctl --user enable --now system-host\n/, /#install-the-host/, moved]) assert.match(served.stderr, command)
  assert.equal(existsSync(unitFile(m)), false)
  assert.doesNotMatch(m.called().slice(before), starts)
  // The commands it names put no part of a unit in place either.
  const named = served.stderr.split('\n').filter((line) => line.startsWith('  ')).join('\n')
  const pasted = spawnSync('/bin/bash', ['-c', named], { env: m.env, encoding: 'utf8', timeout: 60_000 })
  assert.match(pasted.stderr, /not written whole/)
  assert.equal(existsSync(unitFile(m)), false)
  assert.doesNotMatch(m.called().slice(before), starts)
  writeFileSync(launcher(m), whole)

  // Without one it is an interrupted first run. Something else of the person's is where the link goes.
  rmSync(join(m.home, 'state.sqlite'))
  rmSync(link(m))
  writeFileSync(link(m), "the person's own\n")
  const resumed = await install(m)
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.equal(readFileSync(link(m), 'utf8'), "the person's own\n")
  assert.ok(resumed.stderr.includes(`The command is ${launcher(m)}.`), resumed.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  assert.equal(installs(m).length, 2, 'the clone and the one release')
  assert.ok(existsSync(unitFile(m)))
})

test('a run after one that ended between the release and the launcher writes the launcher and keeps the release', { timeout: 300_000 }, async (t) => {
  // A home whose path a shell and a unit file both have to quote.
  const m = machine(t, { at: 'a 100% home' })
  // The git the Check runs with: an update of a release that is there needs a newer one than /usr/bin may hold.
  const realGit = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  symlinkSync(realGit, join(m.bin, 'git'))
  writeFileSync(join(m.home, 'no-unit'), '')
  await install(m)
  rmSync(launcher(m))
  rmSync(join(m.home, 'no-unit'))
  commit(m.origin)

  // With a git too old for that update it says so, and neither runs the update nor names its command.
  rmSync(join(m.bin, 'git'))
  m.standIn('git', `[ "$1" != --version ] || { echo 'git version 2.25.1'; exit 0; }\nexec '${realGit}' "$@"`)
  for (const store of [true, false]) {
    if (store) writeFileSync(join(m.home, 'state.sqlite'), 'store')
    const old = await install(m)
    assert.equal(old.status, 1, old.stderr)
    assert.match(old.stderr, /needs git 2\.31 or later, and this is git 2\.25\.1/)
    assert.doesNotMatch(old.stderr, /^PATH=/m)
    assert.equal(existsSync(launcher(m)), false)
    rmSync(join(m.home, 'state.sqlite'), { force: true })
  }
  rmSync(join(m.bin, 'git'))
  symlinkSync(realGit, join(m.bin, 'git'))

  // With a store it runs nothing and names the command, which works in a shell that has no corepack.
  symlinkSync(join(fixtures, 'corepack'), join(m.home, 'node', `v${NODE_VERSION}`, 'bin', 'corepack'))
  writeFileSync(join(m.home, 'state.sqlite'), 'store')
  const stored = await install(m)
  assert.equal(stored.status, 1, stored.stderr)
  assert.equal(existsSync(launcher(m)), false)
  const command = /^PATH=.*$/m.exec(stored.stderr)?.[0]
  assert.ok(command, stored.stderr)
  const { SYSTEM_HOME: _unset, ...env } = m.env
  const shell = (line: string) => spawnSync('/bin/bash', ['-c', line], { env: { ...env, PATH: m.bin }, cwd: m.dir, encoding: 'utf8', timeout: 100_000 })
  assert.notEqual(shell('command -v corepack').status, 0)
  const pasted = shell(command)
  assert.equal(pasted.status, 0, pasted.stderr)
  assert.ok(existsSync(launcher(m)))
  assert.equal(current(m), `releases/${m.first}`)

  // With none it writes the launcher itself and goes on.
  rmSync(launcher(m))
  rmSync(join(m.home, 'state.sqlite'))
  const resumed = await install(m)
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  assert.ok(existsSync(launcher(m)))

  // The unit it wrote is known again as this home's, whatever its quoting, also when the home is reached through a
  // symlink and the unit names the real path.
  m.env.SYSTEM_HOME = join(m.dir, 'linked')
  symlinkSync(m.home, m.env.SYSTEM_HOME)
  const again = await install(m)
  assert.equal(again.status, 0, again.stderr)
})

test("a unit system-host from elsewhere is left alone, and one that runs another Host stops the script at once", { timeout: 300_000 }, async (t) => {
  // systemd knows a unit of this home from a directory the script does not write to.
  const elsewhere = machine(t)
  elsewhere.systemctl(`'--user cat system-host') printf '%s\\n' '# /etc/systemd/user/system-host.service' '[Service]' 'ExecStart="node" "${elsewhere.home}/current/packages/host/bin/host.ts" serve' ;;`)
  const known = await install(elsewhere)
  assert.equal(known.status, 1, known.stderr)
  assert.match(known.stderr, /\/etc\/systemd\/user\/system-host\.service is there[^]*does not answer/)
  assert.equal(existsSync(unitFile(elsewhere)), false)
  assert.doesNotMatch(elsewhere.called(), starts)

  const foreign = machine(t)
  const command = 'ExecStart="/usr/bin/node" "/srv/other/current/packages/host/bin/host.ts" serve'
  mkdirSync(join(unitFile(foreign), '..'), { recursive: true })
  writeFileSync(unitFile(foreign), `[Service]\n${command}\n`)
  const before = tree(foreign.user)
  const run = await install(foreign)
  assert.equal(run.status, 1, run.stderr)
  assert.ok(run.stderr.includes(unitFile(foreign)) && run.stderr.includes(command), run.stderr)
  assert.deepEqual(tree(foreign.user), before)
  assert.doesNotMatch(foreign.called(), /is-active|^(loginctl|curl)/m)
  assert.doesNotMatch(foreign.called(), starts)
})

test('a clone that was cut short is made again', { timeout: 300_000 }, async (t) => {
  const m = machine(t)
  mkdirSync(join(m.home, 'source'))
  git(join(m.home, 'source'), 'init', '--quiet')
  writeFileSync(join(m.home, 'source', 'theirs'), "the person's work\n")
  const run = await install(m)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  const [aside, ...more] = readdirSync(m.home).filter((name) => /^source\.set-aside-\d{8}T\d{6}Z$/.test(name))
  assert.ok(aside && more.length === 0, readdirSync(m.home).join(' '))
  assert.equal(readFileSync(join(m.home, aside, 'theirs'), 'utf8'), "the person's work\n")
  assert.ok(run.stderr.includes(`${join(m.home, 'source')} has no origin/main, so it was renamed to ${join(m.home, aside)}\n`), run.stderr)
})

test('Darwin, root and a store without an install are refused, and HOME stays as it was', async (t) => {
  const cases: [RegExp, (m: Machine) => void][] = [
    [/^(?![^]*virtual)[^]*macOS.*not supported yet/, (m) => m.standIn('uname', '[ "$1" = -s ] && echo Darwin || echo arm64')],
    [/root/, (m) => m.standIn('id', 'echo 0')],
    [/state\.sqlite.*no install[^]*`host check`[^]*setup\.md/, (m) => (mkdirSync(m.home, { recursive: true }), writeFileSync(join(m.home, 'state.sqlite'), 'store'))],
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

  // With the sum the script names, the archive is unpacked into its place and nothing is left beside it.
  const name = `node-v${NODE_VERSION}-linux-${process.arch}`
  mkdirSync(join(m.dir, name, 'bin'), { recursive: true })
  symlinkSync(process.execPath, join(m.dir, name, 'bin', 'node'))
  const archive = join(m.dir, `${name}.tar.xz`)
  assert.equal(spawnSync('tar', ['-cJf', archive, '-C', m.dir, name]).status, 0)
  m.standIn('curl', `while [ $# -gt 0 ]; do [ "$1" = -o ] && cp '${archive}' "$2"; shift; done`)
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex')
  const good = await install(m, [], script.replace(new RegExp(`(NODE_SHA256_${process.arch}=)\\w+`), `$1${sum}`))
  assert.equal(good.status, 0, good.stderr)
  assert.ok(existsSync(join(m.home, 'node', `v${NODE_VERSION}`, 'bin', 'node')))
  assert.deepEqual(readdirSync(join(m.home, 'node')), [`v${NODE_VERSION}`])
})

/** The commands that allow user namespaces to bubblewrap where AppArmor restricts them. */
const profile = `  printf '%s\\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null\n  sudo apparmor_parser -r /etc/apparmor.d/system-bwrap\n`

/** A bubblewrap that fails where AppArmor restricts user namespaces, and the script with it in the place of /usr/bin/bwrap. */
function restricted(t: TestContext) {
  const m = machine(t)
  m.standIn('bwrap', 'exit 1')
  m.standIn('cat', '[ "$1" = /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && echo 1 || exec /bin/cat "$@"')
  return { ...m, text: script.replace('APPARMOR_BWRAP=/usr/bin/bwrap\n', `APPARMOR_BWRAP='${join(m.bin, 'bwrap')}'\n`) }
}

test('on a terminal the sudo commands run after y, and after no other answer', { timeout: 100_000 }, async (t) => {
  const m = restricted(t)
  // Reads what is piped to it, as tee does.
  m.standIn('sudo', '[ "$1" != tee ] || /bin/cat >/dev/null')
  for (const answer of ['n', '']) {
    const run = await onTerminal(m, answer, m.text)
    assert.equal(run.status, 1, run.output)
    assert.match(run.output, /Run them now\? \[y\/N\] [^]*this command again/)
    assert.doesNotMatch(m.called(), /^sudo/m)
  }
  const yes = await onTerminal(m, 'y', m.text)
  assert.match(yes.output, /still cannot make a process namespace/)
  assert.match(yes.output, /\/etc\/apparmor\.d\/system-bwrap was written[^]*sudo apparmor_parser -R \/etc\/apparmor\.d\/system-bwrap && sudo rm \/etc\/apparmor\.d\/system-bwrap/)
  assert.doesNotMatch(yes.output, /when-something-fails/)
  assert.deepEqual(m.called().match(/^sudo .*$/gm)?.sort(), ['sudo apparmor_parser -r /etc/apparmor.d/system-bwrap', 'sudo tee /etc/apparmor.d/system-bwrap'])
})

test('without a terminal the sudo commands are printed and not run', async (t) => {
  const failing = restricted(t)
  const run = await install(failing, [], failing.text)
  assert.equal(run.status, 1, run.stderr)
  // What the profile allows is said before the commands that make it.
  assert.match(run.stderr, /any program of this machine can then make user namespaces through \/usr\/bin\/bwrap, which the restriction otherwise prevents\.[^]*this needs these commands/)
  assert.ok(run.stderr.includes(profile), run.stderr)
  assert.match(run.stderr, /this command again/)
  assert.doesNotMatch(failing.called(), /^sudo/m)

  // The profile would not reach another bubblewrap, so nothing is asked.
  const other = await install(failing)
  assert.equal(other.status, 1, other.stderr)
  assert.ok(other.stderr.includes(`the first bwrap on PATH is ${join(failing.bin, 'bwrap')}`), other.stderr)
  assert.doesNotMatch(other.stderr, asked)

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
