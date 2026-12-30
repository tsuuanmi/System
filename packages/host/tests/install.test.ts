/**
 * `install.sh`, piped to bash on a scratch HOME against a scratch origin of fake releases, whose `update` is the real
 * one. The programs that would touch the machine or the network are stand-ins first on PATH and record their calls, and
 * the script runs in a session of its own, so it has no terminal unless a test gives it a pseudo-terminal. A test that
 * names no platform runs on that of this machine; those of macOS run on Linux too, on stand-ins of what a Mac has.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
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
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { launcherText } from '../src/release.ts'
import { plistText } from '../src/unit.ts'
import { commit, git } from './fixtures/origin.ts'

const root = resolve(import.meta.dirname, '..', '..', '..')
const script = readFileSync(join(root, 'install.sh'), 'utf8')
const fixtures = resolve(import.meta.dirname, 'fixtures', 'bin')
const onMac = process.platform === 'darwin'
/** For a test of what only Linux has. */
const linux = onMac && 'Linux: a Mac has no systemd, loginctl, bubblewrap or AppArmor'
const DAEMON = '/Library/LaunchDaemons/system-host.plist'
const ROOT_COPY = '/var/root/system-host.plist'
const NODE_VERSION = /NODE_VERSION=(\S+)/.exec(script)![1]!

/** Programs of Linux that a Mac may not have. */
const absent = ['systemctl', 'systemd-analyze', 'loginctl', 'bwrap', 'timeout', 'sha256sum', 'xz']

/**
 * A scratch HOME whose git reads the repository's URL from a scratch origin; `node` puts a Node where the script looks,
 * `at` names a SYSTEM_HOME other than the default `~/.system`, and `mac` makes it a Mac. `text` is the script for it.
 */
function machine(t: TestContext, { node = true, at = '', mac = onMac } = {}) {
  // A Mac's own temporary directory has so long a name that the socket of a home below it is refused.
  const dir = realpathSync(mkdtempSync(join(onMac ? '/tmp' : tmpdir(), 'system-install-')))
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
  const daemon = join(dir, 'system-host.plist')
  // Where only root can write on a Mac.
  const copy = join(dir, 'root-copy.plist')
  const job = join(dir, 'job')
  if (mac) {
    const launchd = `exec '${process.execPath}' '${join(fixtures, '..', 'launchd.ts')}'`
    // Of the processor of this machine, whose Node the tests run.
    const arm = process.arch === 'arm64'
    standIn('uname', `[ "$1" = -s ] && echo Darwin || echo ${arm ? 'arm64' : 'x86_64'}`)
    standIn('sysctl', arm ? 'echo 1' : 'exit 1')
    standIn('sw_vers', 'echo 15.8.3')
    standIn('xcode-select', 'echo /Library/Developer/CommandLineTools')
    standIn('launchctl', `${launchd} launchctl "$@"`)
    standIn('sudo', `${launchd} sudo "$@"`)
    for (const name of absent) standIn(name, 'exit 127')
    // The link of a Mac, which leads on to a directory of another name.
    standIn(
      'readlink',
      `case "$*" in /etc/localtime) echo /var/db/timezone/zoneinfo/Asia/Tokyo ;; '-f /etc/localtime') echo /usr/share/zoneinfo.default/Asia/Tokyo ;; *) PATH=/usr/bin:/bin exec readlink "$@" ;; esac`,
    )
  }
  // Knows no unit of its own: `cat` finds none unless a test says otherwise.
  const systemctl = (cases = '') =>
    standIn(
      'systemctl',
      `case "$*" in ${cases} --version) echo 'systemd 245 (245.4)' ;; '--user show-environment') ;; '--user cat system-host') exit 1 ;; *) exec '${fixtures}/systemctl' "$@" ;; esac`,
    )
  if (!mac) {
    systemctl()
    for (const name of ['systemd-analyze', 'sudo', 'bwrap']) standIn(name)
    // Grants linger, and says so when asked.
    standIn('loginctl', `[ "$1" != show-user ] || echo yes`)
  }
  // Delivers these bytes in place of the file asked for.
  standIn('curl', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo "other bytes" > "$2"; shift; done')
  const src = resolve(import.meta.dirname, '..', 'src')
  const env: Record<string, string> = {
    HOME: user,
    TMPDIR: tmp,
    PATH: `${bin}:${fixtures}:/usr/bin:/bin`,
    FAKE_SOCKET_MODULE: resolve(src, '..', '..', 'api', 'src', 'socket.ts'),
    FAKE_HOST_SRC: src,
    ...(mac ? { FAKE_MACOS: '1', FAKE_JOB: job } : {}),
    ...(at ? { SYSTEM_HOME: home } : {}),
  }
  t.after(() => {
    try {
      process.kill(Number(readFileSync(join(home, 'host.pid'), 'utf8')), 'SIGKILL')
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  const text = script
    .replace(`DAEMON=${DAEMON}\n`, `DAEMON='${daemon}'\n`)
    .replace(`ROOT_COPY=${ROOT_COPY}\n`, `ROOT_COPY='${copy}'\n`)
    // This machine may have a copy of its own.
    .replace(/^OWN_BWRAP=.*$/m, `OWN_BWRAP='${join(dir, 'libexec', 'system', 'bwrap')}'`)
  return {
    dir,
    user,
    home,
    origin,
    bin,
    first,
    env,
    text,
    daemon,
    copy,
    job,
    mac,
    standIn,
    systemctl,
    called: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : ''),
  }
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
function install(m: Machine, args: string[] = [], text = m.text): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const child = spawn('/bin/bash', ['-s', '--', ...args], { env: m.env, cwd: m.dir, detached: true, timeout: 200_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  child.stdin.end(text)
  return new Promise((done) => child.on('close', (status) => done({ status, stdout, stderr })))
}

/** The commands for root that a run without a terminal printed. */
const rootCommands = (stderr: string) =>
  stderr
    .split('\n')
    .filter((line) => /^  (if .*)?sudo /.test(line))
    .map((line) => line.slice(2))

/** The script run to its end. A Mac without a terminal stops at the commands for root: they are run as printed, and then the script again. */
async function finish(m: Machine, args: string[] = [], text = m.text) {
  const run = await install(m, args, text)
  const commands = rootCommands(run.stderr)
  if (!m.mac || run.status !== 1 || commands.length === 0) return run
  const administrator = spawnSync('/bin/bash', ['-ec', commands.join('\n')], {
    env: { ...m.env, HOME: '/', SYSTEM_HOME: '' },
    cwd: '/',
    input: 'y\n',
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.equal(administrator.status, 0, administrator.stderr)
  const last = await install(m, args, text)
  return { ...last, stderr: run.stderr + last.stderr }
}

/** Python: bash reads the script of the second argument, on a terminal of its own where the first is typed at the first question, a y at each later one if it was y and options follow, and a y at the look of a Mac. */
const TERMINAL = `
import os, pty, re, sys
answer, script, *args = sys.argv[1:]
pid, terminal = pty.fork()
if pid == 0:
    os.dup2(os.open(script, os.O_RDONLY), 0)
    os.execv('/bin/bash', ['/bin/bash', '-s', '--', *args])
seen = looked = b''
while True:
    try:
        chunk = os.read(terminal, 4096)
    except OSError:
        break
    if not chunk:
        break
    os.write(1, chunk)
    if seen is not None:
        seen += chunk
        if b'[y/N] ' in seen:
            os.write(terminal, answer.encode() + b'\\n')
            seen = None
        continue
    looked += chunk
    if answer == 'y' and args and b'[y/N] ' in looked:
        os.write(terminal, b'y\\n')
        looked = b''
    # A printed line holds the question's words too, with %s where the question names the account.
    if re.search(rb'which runs as [^%]*\\? Type y: ', looked):
        os.write(terminal, b'y\\n')
        looked = b''
status = os.waitpid(pid, 0)[1]
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 1)
`

/** The script piped to bash on a pseudo-terminal, where `answer` is typed at its first question, and with `args` a `y` at every one. */
function onTerminal(m: Machine, answer: string, text = m.text, args: string[] = []): Promise<{ status: number | null; output: string }> {
  const file = join(m.dir, 'install.sh')
  writeFileSync(file, text)
  const child = spawn('python3', ['-c', TERMINAL, answer, file, ...args], {
    env: m.env,
    cwd: m.dir,
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 60_000,
    killSignal: 'SIGKILL',
  })
  let output = ''
  child.stdout!.on('data', (chunk) => (output += chunk))
  return new Promise((done) => child.on('close', (status) => done({ status, output })))
}

/** Every path below `dir`, with what it is. */
const tree = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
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
const installs = (m: Machine) =>
  readFileSync(join(m.home, 'corepack.log'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))

test('one command installs a serving Host; run again it downloads, updates and restarts nothing, and leaves a stopped Host stopped', {
  timeout: 300_000,
  skip: linux,
}, async (t) => {
  const m = machine(t)
  // Says so if the unit file is there at the moment linger is asked for.
  m.standIn('loginctl', `case "$*" in *show-user*) echo yes ;; *enable-linger*) [ ! -e '${unitFile(m)}' ] || echo 'unit before linger' >&2 ;; esac`)
  // The directory of the units is there and open to the group, and so would be what the script makes.
  // The machine's Node is too old for the commands of the guide.
  m.standIn('node', 'echo v18.20.4')
  const units = join(m.user, '.config', 'systemd', 'user')
  mkdirSync(units, { recursive: true })
  chmodSync(units, 0o775)
  const run = await install(m, [], `umask 002\n${m.text}`)
  assert.equal(run.status, 0, run.stderr)
  for (const path of [units, unitFile(m)]) assert.equal(statSync(path).mode & 0o022, 0, `${path} is not writable by the group`)
  assert.doesNotMatch(run.stderr, /unit before linger/)
  assert.equal(current(m), `releases/${m.first}`)
  const unit = readFileSync(unitFile(m), 'utf8')
  assert.match(unit, /ExecStart=.*" serve\n/)
  assert.match(unit, new RegExp(`Environment="PATH=.*:${m.user}/\\.local/bin[:"]`))
  assert.match(m.called(), /loginctl .*enable-linger.*\nsystemctl --user daemon-reload\nsystemctl --user enable --now system-host\n/)
  assert.equal(readlinkSync(join(m.user, '.local', 'bin', 'system')), join(m.home, 'bin', 'system'))
  for (const left of [
    /claude/i,
    /gh auth login/,
    /add-an-account\.md/,
    /add-a-project\.md/,
    /connect-a-coordinator\.md/,
    /back-up\.md/,
    /\.local\/bin.*PATH/,
    /time zone/i,
  ])
    assert.match(run.stdout, left)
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
  assert.ok(
    pause.stderr.endsWith(` after a minute: journalctl --user -u system-host has the reason of a crash.
While systemctl --user is-active system-host prints active or activating, systemd starts a crashed Host again by itself: start nothing, wait and ask again: ${launcher(m)} host status\n`),
    pause.stderr,
  )
  assert.doesNotMatch(m.called().slice(asking), /systemctl .*(enable|start|daemon-reload)/)

  // systemd is still starting it, as just after a login: it answers only after the script has asked. Linger is off.
  m.standIn(
    'systemctl',
    `case "$*" in --version) echo 'systemd 245 (245.4)' ;; '--user show-environment') ;; '--user is-active'*) exec '${fixtures}/systemctl' --user enable --now system-host ;; *) exec '${fixtures}/systemctl' "$@" ;; esac`,
  )
  m.standIn('loginctl', `[ "$1" != show-user ] || echo no`)
  const starting = await install(m)
  assert.equal(starting.status, 0, starting.stderr)
  assert.ok(starting.stdout.includes(stops), starting.stdout)
  assert.doesNotMatch(starting.stderr, asked)
  assert.doesNotMatch(m.called(), /^sudo/m)
})

test('a run after one that ended between the release and the unit finishes without a second update', { timeout: 300_000, skip: linux }, async (t) => {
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
  writeFileSync(launcher(m), whole.replace('\n', '\n[ "$1" != unit ] || { printf \'[Unit]\\nDescription=System Host\\n\'; exit 0; }\n'))
  const starting = m.called().length
  const cut = await install(m)
  assert.equal(cut.status, 1, cut.stderr)
  assert.ok(
    cut.stderr.includes(`the unit could not be written whole, so ${unitFile(m)} was not made and nothing was started: free space on the disk`),
    cut.stderr,
  )
  assert.deepEqual(readdirSync(join(unitFile(m), '..')), [])
  assert.doesNotMatch(m.called().slice(starting), /systemctl .*(enable|start|daemon-reload)/)

  // With a store the home has served before, as after its unit was removed: nothing is written or started.
  writeFileSync(join(m.home, 'state.sqlite'), 'store')
  const before = m.called().length
  const served = await install(m)
  assert.equal(served.status, 1, served.stderr)
  assert.match(served.stderr, /has served before[^]*bin\/system unit > /)
  for (const command of [
    /mkdir -p .*\.config\/systemd\/user\n/,
    /chmod go-w .*\.config\/systemd\/user .*system-host\.service\n/,
    /systemctl --user daemon-reload\n/,
    /systemctl --user enable --now system-host\n/,
    /install\.md#by-hand/,
    moved,
  ])
    assert.match(served.stderr, command)
  assert.equal(existsSync(unitFile(m)), false)
  assert.doesNotMatch(m.called().slice(before), starts)
  // The commands it names put no part of a unit in place either.
  const named = served.stderr
    .split('\n')
    .filter((line) => line.startsWith('  '))
    .join('\n')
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
  const m = machine(t, { at: "a 100% home & more's" })
  // The git the Check runs with: an update of a release that is there needs a newer one than /usr/bin may hold.
  const realGit = spawnSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const newGit = () => m.standIn('git', `exec '${realGit}' "$@"`)
  newGit()
  writeFileSync(join(m.home, 'no-unit'), '')
  await install(m)
  rmSync(launcher(m))
  rmSync(join(m.home, 'no-unit'))
  commit(m.origin)

  // With a git too old for that update it says so, and neither runs the update nor names its command.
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
  newGit()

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
  const resumed = await finish(m)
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

test('a unit system-host from elsewhere is left alone, and one that runs another Host stops the script at once', {
  timeout: 300_000,
  skip: linux,
}, async (t) => {
  // systemd knows a unit of this home from a directory the script does not write to.
  const elsewhere = machine(t)
  elsewhere.systemctl(
    `'--user cat system-host') printf '%s\\n' '# /etc/systemd/user/system-host.service' '[Service]' 'ExecStart="node" "${elsewhere.home}/current/packages/host/bin/host.ts" serve' ;;`,
  )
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
  const run = await finish(m)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(current(m), `releases/${m.first}`)
  const [aside, ...more] = readdirSync(m.home).filter((name) => /^source\.set-aside-\d{8}T\d{6}Z$/.test(name))
  assert.ok(aside && more.length === 0, readdirSync(m.home).join(' '))
  assert.equal(readFileSync(join(m.home, aside, 'theirs'), 'utf8'), "the person's work\n")
  assert.ok(run.stderr.includes(`${join(m.home, 'source')} has no origin/main, so it was renamed to ${join(m.home, aside)}\n`), run.stderr)
})

test('another system, root, a Mac that is too old or without its Command Line Tools and a store without an install are refused, and HOME stays as it was', async (t) => {
  const cases: [RegExp, (m: Machine) => void, boolean?][] = [
    [/this is FreeBSD, and System needs Linux or macOS/, (m) => m.standIn('uname', 'echo FreeBSD')],
    ...(onMac ? [] : [[/runs as root/, (m) => m.standIn('id', 'echo 0')] as [RegExp, (m: Machine) => void]]),
    [/runs as root/, (m) => m.standIn('id', 'echo 0'), true],
    [/architecture ppc is not supported/, (m) => m.standIn('uname', '[ "$1" = -s ] && echo Darwin || echo ppc'), true],
    ...['13.4.1', '12.7.6', ''].map((version): [RegExp, (m: Machine) => void, boolean] => [
      /needs macOS 13\.5 or later/,
      (m) => m.standIn('sw_vers', `echo ${version}`),
      true,
    ]),
    [
      /Command Line Tools.*xcode-select --install at the desktop/,
      (m) => m.standIn('xcode-select', "echo 'xcode-select: error: unable to get active developer directory' >&2; exit 2"),
      true,
    ],
    [
      /state\.sqlite.*no install[^]*`host check`[^]*install\.md#by-hand/,
      (m) => (mkdirSync(m.home, { recursive: true }), writeFileSync(join(m.home, 'state.sqlite'), 'store')),
    ],
  ]
  for (const [reason, arrange, mac = onMac] of cases) {
    const m = machine(t, { node: false, mac })
    arrange(m)
    const before = tree(m.user)
    const run = await install(m)
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, reason)
    assert.deepEqual(tree(m.user), before)
    assert.doesNotMatch(m.called(), /^(curl|sudo)|xcode-select --install/m)
  }
})

/** The script for a machine whose curl delivers an archive of Node for `arch`, with the sum of that archive. */
function delivers(m: Machine, arch: string): string {
  const name = `node-v${NODE_VERSION}-${m.mac ? 'darwin' : 'linux'}-${arch}`
  mkdirSync(join(m.dir, name, 'bin'), { recursive: true })
  symlinkSync(process.execPath, join(m.dir, name, 'bin', 'node'))
  const archive = join(m.dir, `${name}.tar.${m.mac ? 'gz' : 'xz'}`)
  assert.equal(spawnSync('tar', [m.mac ? '-czf' : '-cJf', archive, '-C', m.dir, name]).status, 0)
  m.standIn('curl', `while [ $# -gt 0 ]; do [ "$1" = -o ] && cp '${archive}' "$2"; shift; done`)
  const sum = createHash('sha256').update(readFileSync(archive)).digest('hex')
  const text = m.text.replace(new RegExp(`(NODE_SHA256_${m.mac ? 'darwin_' : ''}${arch}=)\\w+`), `$1${sum}`)
  assert.notEqual(text, m.text)
  return text
}

test('a Node whose checksum differs is not unpacked', async (t) => {
  const m = machine(t, { node: false })
  const run = await install(m)
  assert.notEqual(run.status, 0)
  assert.match(run.stderr, /checksum.*differs/)
  assert.match(m.called(), new RegExp(`curl .*https://nodejs\\.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-${process.platform}-`))
  assert.deepEqual(readdirSync(join(m.home, 'node')), [])

  // With the sum the script names, the archive is unpacked into its place and nothing is left beside it.
  const good = await finish(m, [], delivers(m, process.arch))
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

test('on a terminal the sudo commands run after y, and after no other answer', { timeout: 300_000, skip: linux }, async (t) => {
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
  assert.match(
    yes.output,
    /\/etc\/apparmor\.d\/system-bwrap was written[^]*sudo apparmor_parser -R \/etc\/apparmor\.d\/system-bwrap && sudo rm \/etc\/apparmor\.d\/system-bwrap/,
  )
  assert.doesNotMatch(yes.output, /when-something-fails/)
  assert.deepEqual(
    m
      .called()
      .match(/^sudo .*$/gm)
      ?.sort(),
    ['sudo apparmor_parser -r /etc/apparmor.d/system-bwrap', 'sudo tee /etc/apparmor.d/system-bwrap'],
  )
})

test('without a terminal the sudo commands are printed and not run', { skip: linux }, async (t) => {
  const failing = restricted(t)
  const run = await install(failing, [], failing.text)
  assert.equal(run.status, 1, run.stderr)
  // What the profile allows is said before the commands that make it.
  assert.match(
    run.stderr,
    /any program of this machine can then make user namespaces through \/usr\/bin\/bwrap, which the restriction otherwise prevents\.[^]*this needs these commands/,
  )
  assert.ok(run.stderr.includes(profile), run.stderr)
  assert.match(run.stderr, /this command again/)
  assert.doesNotMatch(failing.called(), /^sudo/m)

  // The profile would not reach another bubblewrap, so nothing is asked.
  const other = await install(failing, [], script)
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

test('--check says what is missing and what is there, and changes and starts nothing', { timeout: 300_000 }, async (t) => {
  const m = machine(t)
  const before = tree(m.user)
  const bare = await install(m, ['--check'])
  assert.equal(bare.status, 1, bare.stderr)
  for (const line of [/^missing  a release in /m, /^missing  the service system-host: /m, /^missing  the Host answers: /m, /^ok       git$/m])
    assert.match(bare.stdout, line)
  assert.deepEqual(tree(m.user), before)
  assert.doesNotMatch(m.called(), /^(curl|sudo)|enable|start|bootstrap/m)

  assert.equal((await finish(m)).status, 0)
  const calls = m.called().length
  const whole = await install(m, ['--check'])
  assert.equal(whole.status, 0, whole.stdout + whole.stderr)
  assert.match(whole.stdout, /^ok[^]*\nNothing is missing, and nothing was changed\.\n$/)
  assert.doesNotMatch(whole.stdout, /^missing/m)
  assert.doesNotMatch(m.called().slice(calls), /^(curl|sudo)|enable|start|bootstrap/m)

  // Another program of that name is not System's command.
  rmSync(link(m))
  writeFileSync(link(m), '')
  const taken = await install(m, ['--check'])
  assert.equal(taken.status, 1)
  assert.match(taken.stdout, /^missing  ~\/\.local\/bin\/system: /m)
})

test('options that do not belong to the role, and a role a machine cannot have, are refused', async (t) => {
  const m = machine(t, { node: false })
  const before = tree(m.user)
  for (const args of [
    ['--role', 'server'],
    ['--role'],
    ['--key', 'ssh-ed25519 AAAA'],
    ['--role', 'client', '--to', m.first],
    ['--role', 'worker', '--key', 'ssh-ed25519 AAAA', '--to', m.first],
  ]) {
    const run = await install(m, args)
    assert.equal(run.status, 2, args.join(' '))
    assert.match(run.stderr, /^usage: /)
  }
  // The token goes to that address, and the address into printed commands.
  for (const url of ["https://host.example/mcp'; id", 'http://host.example/mcp', 'http://localhost.example/mcp'])
    assert.match((await install(m, ['--role', 'client', '--url', url])).stderr, /--url takes an https address/)
  const mac = await install(machine(t, { mac: true }), ['--role', 'worker'])
  assert.equal(mac.status, 1)
  assert.match(mac.stderr, /a worker needs Linux/)
  if (!onMac) {
    const other = await install(m, ['--role', 'worker'], m.text.replace('\nACCOUNT=system\n', '\nACCOUNT=nobody-here\n'))
    assert.equal(other.status, 1)
    assert.match(other.stderr, /without --key this runs in the account nobody-here/)
  }
  assert.deepEqual(tree(m.user), before)
})

test('a client makes one token that only its user can read, shows its digest alone, and asks the Host with it', { timeout: 300_000 }, async (t) => {
  const m = machine(t, { node: false })
  const dir = join(m.home, 'mcp')
  assert.equal((await install(m, ['--role', 'client', '--check'])).status, 1)
  assert.equal(existsSync(m.home), false)

  const run = await install(m, ['--role', 'client', '--url', 'https://host.example/mcp'], `umask 002\n${m.text}`)
  assert.equal(run.status, 0, run.stderr)
  const token = readFileSync(join(dir, 'token'), 'utf8')
  assert.match(token, /^[0-9a-f]{64}$/)
  assert.deepEqual(
    [dir, join(dir, 'token'), join(dir, 'headers.sh')].map((path) => statSync(path).mode & 0o777),
    [0o700, 0o600, 0o700],
  )
  assert.ok(run.stdout.includes(`  sha256:${createHash('sha256').update(token).digest('hex')}\n`), run.stdout)
  assert.ok(!(run.stdout + run.stderr).includes(token), 'the token is not printed')
  const settings = JSON.parse(/ system '(.*)'$/m.exec(run.stdout)![1]!)
  assert.equal(settings.url, 'https://host.example/mcp')
  const headers = spawnSync(settings.headersHelper, { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(headers.stdout), { Authorization: `Bearer ${token}` })

  const again = await install(m, ['--role', 'client'])
  assert.equal(again.status, 0, again.stderr)
  assert.equal(readFileSync(join(dir, 'token'), 'utf8'), token)

  let known = false
  let answer = '<html>'
  let asked = 0
  const host = createServer((request, response) => {
    asked++
    const right = known && request.headers.authorization === `Bearer ${token}`
    response.writeHead(right ? 200 : 401).end(answer)
  }).listen(0, '127.0.0.1')
  t.after(() => host.close())
  await once(host, 'listening')
  const url = `http://127.0.0.1:${(host.address() as AddressInfo).port}/mcp`
  m.standIn('curl', 'exec /usr/bin/curl "$@"')
  // A proxy that the environment names, for this machine's own addresses too.
  const proxied: string[] = []
  const proxy = createServer((request, response) => {
    proxied.push(request.url!)
    response.writeHead(502).end()
  })
    .on('connect', (request, socket) => {
      proxied.push(request.url!)
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
    })
    .listen(0, '127.0.0.1')
  t.after(() => proxy.close())
  await once(proxy, 'listening')
  m.env.http_proxy = m.env.https_proxy = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  const unknown = await install(m, ['--role', 'client', '--check', '--url', url])
  assert.equal(unknown.status, 1)
  assert.ok(unknown.stdout.includes(`missing  ${url} takes the token`), unknown.stdout)
  assert.deepEqual([asked, proxied], [1, []], 'an address of this machine is asked directly')
  known = true
  // A page that anything else serves there is no Host.
  assert.equal((await install(m, ['--role', 'client', '--check', '--url', url])).status, 1)
  const initialized = (name: string) => `{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","serverInfo":{"name":"${name}"}}}`
  // Nor is another server of the same protocol.
  answer = initialized('model')
  assert.equal((await install(m, ['--role', 'client', '--check', '--url', url])).status, 1)
  answer = initialized('system')
  assert.equal((await install(m, ['--role', 'client', '--check', '--url', url])).status, 0)
  assert.equal((await install(m, ['--role', 'client', '--check', '--url', url.replace('127.0.0.1', 'localhost')])).status, 0)
  assert.deepEqual(proxied, [])
  // An https address goes through the proxy.
  await install(m, ['--role', 'client', '--check', '--url', 'https://localhost/mcp'])
  assert.deepEqual(proxied, ['localhost:443'])
  // Cut short, the program for the headers is still there and prints none.
  writeFileSync(join(dir, 'headers.sh'), '#!/bin/sh\n')
  assert.equal((await install(m, ['--role', 'client', '--check'])).status, 1)
  assert.ok(!m.called().includes(token), 'the token is no argument of a program')
})

/**
 * A machine where AppArmor lets the bubblewrap of the system make no namespace inside another, as on Ubuntu 26.04, and the
 * script with `own` and `rule` in place of the copy and its profile. Its `sudo` runs what the script gives it, without the
 * owner, and the copy works once a profile was loaded for it.
 */
function nested(t: TestContext, options: Parameters<typeof machine>[1] = {}) {
  const m = machine(t, options)
  const own = join(m.dir, 'libexec', 'system', 'bwrap')
  const rule = join(m.dir, 'system-worker-bwrap')
  const system = join(m.bin, 'bwrap')
  const loaded = join(m.dir, 'loaded')
  // AppArmor goes by the file that a link leads to.
  m.standIn('bwrap', `case "$(readlink -f "$0")" in *libexec*) [ -e '${loaded}' ] ;; *) [ $# -lt 20 ] ;; esac`)
  m.standIn('cat', '[ "$1" = /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && echo 1 || exec /bin/cat "$@"')
  m.standIn(
    'sudo',
    `case "$1" in apparmor_parser) : > '${loaded}'; exit ;; esac
    if [ "$1 $2 $3" = 'install -p -o' ]; then shift 8; exec install -p -m 0750 "$@"; fi
    exec "$@"`,
  )
  const text = m.text.replace(/^PROFILE=.*$/m, `PROFILE='${rule}'`).replace(/^APPARMOR_BWRAP=.*$/m, `APPARMOR_BWRAP='${system}'`)
  return { ...m, text, own, rule, system, loaded }
}

const PUBLIC_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOKG system-machine'

test('for a worker the operator makes an account that the key of the Host opens, and a second run adds nothing', {
  timeout: 300_000,
  skip: linux,
}, async (t) => {
  const m = nested(t)
  const home = join(m.dir, 'worker')
  // The account is there once useradd ran, and has the group of this test.
  m.standIn('useradd', `mkdir '${home}'`)
  m.standIn('getent', `[ -e '${home}' ] && echo 'worker-account:x:1:1:System:${home}:/bin/bash'`)
  const inGroup = (gid: number) => m.standIn('id', `case "$*" in *worker-account*) [ -e '${home}' ] && echo '${gid}' ;; *) exec /usr/bin/id "$@" ;; esac`)
  inGroup(userInfo().gid)
  for (const name of ['socat', 'xz']) m.standIn(name)
  // Becomes the account by its home alone.
  const sudo = readFileSync(join(m.bin, 'sudo'), 'utf8')
  writeFileSync(join(m.bin, 'sudo'), `${sudo.replace('exec "$@"\n', '')}if [ "$1 $2" = '-H -u' ]; then shift 3; HOME='${home}' exec "$@"; fi\nexec "$@"\n`)
  const keys = join(m.dir, 'ssh')
  mkdirSync(keys)
  assert.equal(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(keys, 'ssh_host_ed25519_key')]).status, 0)
  const text = m.text.replace('\nACCOUNT=system\n', '\nACCOUNT=worker-account\n').replace('\nSSH_KEYS=/etc/ssh\n', `\nSSH_KEYS='${keys}'\n`)
  const args = ['--role', 'worker', '--key', PUBLIC_KEY]
  const run = (extra: string[] = []) => install(m, [...args, ...extra], text)

  const wrong = await install(m, ['--role', 'worker', '--key', "ssh-ed25519 AAAA'; id"], text)
  assert.match(wrong.stderr, /takes the one line of the Host's public key/)
  assert.equal((await run(['--check'])).status, 1)
  assert.doesNotMatch(m.called(), /^sudo/m)

  const printed = await run()
  assert.equal(printed.status, 1)
  assert.match(printed.stderr, /^  sudo useradd .* --password '\*' --user-group worker-account$/m)
  assert.doesNotMatch(m.called(), /^sudo/m)
  const first = await onTerminal(m, 'y', text, args)
  assert.equal(first.status, 0, first.output)
  assert.match(m.called(), /^sudo useradd --create-home --shell \/bin\/bash --comment System --password \* --user-group worker-account$/m)
  const authorized = join(home, '.ssh', 'authorized_keys')
  assert.equal(readFileSync(authorized, 'utf8'), `\n${PUBLIC_KEY}\n`)
  assert.equal(statSync(authorized).mode & 0o777, 0o600)

  const again = await onTerminal(m, 'y', text, args)
  assert.equal(again.status, 0, again.output)
  assert.match(again.output, /the account worker-account is there[^]*BEGIN[^]*256 SHA256:[^]*END/)
  assert.equal(readFileSync(m.own, 'utf8'), readFileSync(m.system, 'utf8'))
  assert.equal(readFileSync(authorized, 'utf8'), `\n${PUBLIC_KEY}\n`)
  assert.equal(m.called().match(/^sudo useradd/gm)?.length, 1)
  const looked = await run(['--check'])
  assert.equal(looked.status, 0, looked.stdout)
  // Only the account can read whether the key is there, and the look does not say that nothing is missing.
  assert.match(looked.stdout, /^unknown  whether the key of the Host opens the account[^]*\nAll that could be looked at is there/m)
  assert.doesNotMatch(looked.stdout, /Nothing is missing/)

  assert.deepEqual(
    m
      .called()
      .match(/^sudo (install|tee|mv|apparmor_parser) .*$/gm)
      ?.slice(0, 5),
    [
      // Both by name: a parent that install makes by itself has the umask of the operator, which may shut the account out.
      `sudo install -d -m 0755 ${join(m.own, '..', '..')} ${join(m.own, '..')}`,
      `sudo tee ${join(m.own, '..', 'profile')}`,
      `sudo mv ${join(m.own, '..', 'profile')} ${m.rule}`,
      `sudo apparmor_parser -r ${m.rule}`,
      `sudo install -p -o root -g ${userInfo().gid} -m 0750 ${m.system} ${m.own}`,
    ],
  )
  assert.equal(
    readFileSync(m.rule, 'utf8'),
    `abi <abi/4.0>,\ninclude <tunables/global>\nprofile system-worker-bwrap ${m.own} flags=(unconfined) {\n  userns,\n}\n`,
  )
  // For a git that this script does not build the operator hears at once what to do, and is asked for no packages.
  m.standIn('apt-get')
  const build = await run(['--git', '2.55'])
  assert.doesNotMatch(build.stderr, /this script builds/)
  const other = await run(['--git', '2.1'])
  assert.equal(other.status, 0, other.stderr)
  assert.match(other.stderr, /this script builds 2\.55\.1 only[^]*put a git 2\.1 at/)
  assert.doesNotMatch(other.stderr, /sudo apt-get/)
  rmSync(join(m.bin, 'apt-get'))
  // Without a terminal nothing is confirmed: the commands are shown, and what follows is reached.
  const shown = await run()
  assert.equal(shown.status, 0, shown.stderr)
  assert.match(shown.stderr, /^  sudo -H -u worker-account [^]*^  sudo apparmor_parser /m)
  assert.match(shown.stdout, /is ready once the commands above were run\.[^]*BEGIN/)
  // The look misses a copy without its profile and one of an older bubblewrap, and a run mends both, also a profile that is not loaded.
  rmSync(m.rule)
  assert.equal((await run(['--check'])).status, 1)
  rmSync(m.loaded)
  writeFileSync(m.system, `${readFileSync(m.system, 'utf8')}# updated\n`)
  assert.equal((await onTerminal(m, 'y', text, args)).status, 0)
  assert.ok(existsSync(m.rule) && existsSync(m.loaded))
  assert.equal((await run(['--check'])).status, 0)
  writeFileSync(m.system, `${readFileSync(m.system, 'utf8')}# again\n`)
  assert.equal((await run(['--check'])).status, 1)
  // A command that fails ends the run before anything says that the account is ready.
  const works = readFileSync(join(m.bin, 'sudo'), 'utf8')
  writeFileSync(join(m.bin, 'sudo'), works.replace(/^case .*$/m, 'case "$1" in apparmor_parser) exit 1 ;; esac'))
  const failed = await onTerminal(m, 'y', text, args)
  assert.equal(failed.status, 1)
  assert.doesNotMatch(failed.output, /The account is ready/)
  writeFileSync(join(m.bin, 'sudo'), works)
  assert.equal((await onTerminal(m, 'y', text, args)).status, 0)
  // An account that was made again has another group, which cannot run the copy.
  inGroup(userInfo().gid + 1)
  assert.equal((await run(['--check'])).status, 1)
  inGroup(userInfo().gid)

  // Another key goes on a line of its own, and root touches nothing in the home that the account may have made a link.
  writeFileSync(authorized, PUBLIC_KEY)
  const second = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIother other-machine'
  const before = m.called().length
  assert.equal((await onTerminal(m, 'y', text, ['--role', 'worker', '--key', second])).status, 0)
  assert.deepEqual(readFileSync(authorized, 'utf8').split('\n').filter(Boolean), [PUBLIC_KEY, second])
  const asRoot = m
    .called()
    .slice(before)
    .match(/^sudo (?!-H -u worker-account ).*$/gm)
  assert.ok(asRoot?.length)
  assert.deepEqual(
    asRoot.filter((command) => command.includes(home)),
    [],
  )
  // Where the bubblewrap of the system may do it already, no copy is made.
  rmSync(m.own)
  m.standIn('bwrap')
  assert.equal((await onTerminal(m, 'y', text, args)).status, 0)
  assert.equal(existsSync(m.own), false)

  // Somebody else's account of that name is not touched.
  m.standIn('getent', `echo 'worker-account:x:1:1:System Administrator:${home}:/bin/bash'`)
  assert.match((await run()).stderr, /that this script did not make/)
})

test('in its account a worker gets Node and the System of the commit asked for, which answers as a Host would ask', {
  timeout: 300_000,
  skip: linux,
}, async (t) => {
  const m = nested(t, { node: false, at: 'home' })
  const answers = (answer: string) => {
    const dir = join(m.origin, 'packages', 'verification')
    mkdirSync(join(dir, 'src'), { recursive: true })
    mkdirSync(join(dir, 'bin'), { recursive: true })
    writeFileSync(join(dir, 'src', 'protocol.ts'), 'export const PROTOCOL = 3\n')
    writeFileSync(join(dir, 'bin', 'check-machine.ts'), `console.log(JSON.stringify(${answer}))\n`)
    git(m.origin, 'add', '--all')
    git(m.origin, 'commit', '--quiet', '-m', `answers ${answer}`)
    return git(m.origin, 'rev-parse', 'HEAD')
  }
  const right = answers('{ protocol: 3 }')
  const text = delivers(m, process.arch).replace('\nACCOUNT=system\n', `\nACCOUNT='${userInfo().username}'\n`)
  const work = join(m.home, 'worker')
  const worker = (...args: string[]) => install(m, ['--role', 'worker', ...args], text)

  assert.equal((await worker('--check')).status, 1)
  assert.equal(existsSync(m.home), false)
  // The operator's part comes first, and leads the account to the copy.
  assert.match((await worker()).stderr, /the operator runs this first/)
  mkdirSync(join(m.own, '..'), { recursive: true })
  assert.equal(spawnSync('cp', ['-p', m.system, m.own]).status, 0)
  for (const path of [m.rule, m.loaded]) writeFileSync(path, '')
  const run = await worker()
  assert.equal(run.status, 0, run.stderr)
  assert.equal(git(work, 'rev-parse', 'HEAD'), right)
  assert.ok(run.stdout.includes(`  checkout: ${work}\n  node: ${join(m.user, 'system-worker', 'tools', 'node')}\n`), run.stdout)
  assert.equal(readlinkSync(join(m.user, 'system-worker', 'tools', 'bin', 'bwrap')), m.own)
  // System hides its home from the commands of an Attempt, so what they run is not in it.
  assert.deepEqual(
    readdirSync(m.home).filter((name) => name !== 'corepack.log'),
    ['worker'],
  )
  assert.deepEqual(installs(m), [{ cwd: work, args: ['pnpm', 'install', '--frozen-lockfile'] }])
  assert.doesNotMatch(m.called(), /^sudo/m)
  assert.equal((await worker('--check', '--to', right)).status, 0)
  writeFileSync(m.system, `${readFileSync(m.system, 'utf8')}# updated\n`)
  assert.match((await worker('--check', '--to', right)).stdout, /^missing  .* is a copy of the system's bubblewrap/m)
  assert.equal(spawnSync('cp', ['-p', m.system, m.own]).status, 0)
  // A branch is that of the origin, also once it has moved.
  writeFileSync(join(m.origin, 'later'), '')
  git(m.origin, 'add', '--all')
  git(m.origin, 'commit', '--quiet', '-m', 'later')
  assert.equal((await worker('--to', 'main')).status, 0)
  assert.equal(git(work, 'rev-parse', 'HEAD'), git(m.origin, 'rev-parse', 'HEAD'))
  assert.equal((await worker('--check', '--to', 'main')).status, 0)

  // A later commit is one that a Host's request finds something missing for.
  const newer = answers("{ protocol: 3, unable: 'no socat' }")
  assert.equal((await worker('--check', '--to', newer)).status, 1)
  assert.equal((await worker('--to', right.slice(0, 10))).status, 0)
  const failing = await worker('--to', newer)
  assert.equal(failing.status, 1)
  assert.match(failing.stderr, /no socat[^]*the program for Checks does not run here/)
  assert.equal(git(work, 'rev-parse', 'HEAD'), newer)
  // Nor is it one that refuses the request.
  assert.equal((await worker('--to', answers("{ refused: 'another protocol' }"))).status, 1)
  // What did not answer is not said to be there.
  assert.equal((await worker('--check', '--to', newer)).status, 1)
  assert.equal((await worker('--to', right)).status, 0)
  assert.equal(git(work, 'rev-parse', 'HEAD'), right)

  // The settings of the Host name this program.
  rmSync(join(m.user, 'system-worker', 'tools', 'node'))
  assert.equal((await worker('--check', '--to', right)).status, 1)
  assert.equal((await worker('--to', right)).status, 0)

  // A second run of the same commit that is cut leaves nothing that is said to be there.
  m.standIn('corepack', 'exit 1')
  assert.notEqual((await worker('--to', right)).status, 0)
  assert.equal((await worker('--check', '--to', right)).status, 1)
  rmSync(join(m.bin, 'corepack'))
  assert.equal((await worker('--to', right)).status, 0)

  // A git of another version than the Host's is built, never from an archive with another sum.
  m.standIn('git', `[ "$1" != --version ] || { echo 'git version 2.53.0'; exit; }\nexec /usr/bin/git "$@"`)
  m.standIn('make')
  const built = await worker('--git', '2.55')
  assert.equal(built.status, 1)
  assert.match(built.stderr, /checksum of the downloaded git differs/)
  assert.match((await worker('--git', '2.54')).stderr, /builds 2\.55\.1 only/)
  assert.doesNotMatch(m.called(), /^make/m)

  // One that somebody put there is taken, in its own directory on PATH, and no longer once the system's fits.
  const own = join(m.user, 'system-worker', 'git', 'bin')
  mkdirSync(own, { recursive: true })
  writeFileSync(join(own, 'git'), `#!/bin/sh\n[ "$1" != --version ] || { echo 'git version 2.54.1'; exit; }\nexec /usr/bin/git "$@"\n`)
  chmodSync(join(own, 'git'), 0o755)
  const wrapper = () => readFileSync(join(m.user, 'system-worker', 'tools', 'node'), 'utf8')
  assert.equal((await worker('--git', '2.54', '--to', right)).status, 0)
  assert.ok(wrapper().includes(`/tools/bin:${own}:`), wrapper())
  assert.equal((await worker('--git', '2.54', '--check')).status, 0)
  assert.equal((await worker('--git', '2.53', '--to', right)).status, 0)
  assert.ok(!wrapper().includes(own), wrapper())
})

test('a script cut before its last line changes and calls nothing', async (t) => {
  const m = machine(t, { node: false })
  const before = tree(m.user)
  const run = await install(m, [], m.text.trimEnd().split('\n').slice(0, -1).join('\n') + '\n')
  assert.equal(run.stdout + m.called(), '')
  assert.deepEqual(tree(m.user), before)
})

/** The property list of a home, as `system unit` prints it for the PATH of the script. */
const listOf = (m: Machine) =>
  plistText({
    node: process.execPath,
    launcher: join(m.home, 'current', 'packages', 'host', 'bin', 'host.ts'),
    path: `${join(m.home, 'node', `v${NODE_VERSION}`, 'bin')}:${m.env.PATH}:${m.user}/.local/bin`,
    home: m.home,
    user: userInfo().username,
    logs: join(m.home, 'logs'),
  })
/** What only root may change, asked for. */
const loads = /^sudo|^launchctl bootstrap/m
const absentCalled = new RegExp(`^(${absent.join('|')}) `, 'm')

test('on macOS one command installs a Host that launchd keeps; run again it downloads, updates and loads nothing, and leaves a stopped Host stopped', {
  timeout: 300_000,
}, async (t) => {
  const m = machine(t, { node: false, mac: true })
  const run = await onTerminal(m, 'y', delivers(m, process.arch))
  assert.equal(run.status, 0, run.output)
  assert.match(run.output, /a trial, not supported/)
  assert.equal(run.output.split('[y/N]').length, 2, 'one question')
  assert.deepEqual(m.called().match(/^sudo .*$/gm), [
    `sudo install -o root -g wheel -m 0644 ${m.home}/system-host.plist ${m.copy}`,
    `sudo /bin/chmod -N ${m.copy}`,
    `sudo plutil -p ${m.copy}`,
    `sudo plutil -extract UserName raw -expect string ${m.copy}`,
    `sudo mv ${m.copy} ${m.daemon}`,
    `sudo launchctl bootstrap system ${m.daemon}`,
  ])
  assert.equal(readFileSync(m.daemon, 'utf8'), listOf(m))
  assert.equal(existsSync(join(m.home, 'system-host.plist')), false, 'the copy in the home is removed')
  assert.equal(statSync(join(m.home, 'logs')).mode & 0o777, 0o700)
  assert.equal(current(m), `releases/${m.first}`)
  assert.deepEqual(readdirSync(join(m.home, 'node')), [`v${NODE_VERSION}`])
  assert.equal(readlinkSync(link(m)), launcher(m))
  assert.match(run.output, /The Host is serving[^]*add-an-account\.md[^]*in the time zone of this machine: Asia\/Tokyo, \S+ UTC[+-]\d{4}\r?\n/)
  assert.doesNotMatch(run.output, /log out/)

  // The person changed the list. Nothing is fetched for a complete install.
  writeFileSync(m.daemon, `${listOf(m)}<!-- the person's line -->\n`)
  const served = readFileSync(join(m.home, 'host.pid'), 'utf8')
  const newer = commit(m.origin)
  const before = m.called().length
  const again = await install(m, ['--to', newer])
  assert.equal(again.status, 0, again.stderr)
  assert.doesNotMatch(again.stderr, asked)
  assert.equal(current(m), `releases/${m.first}`)
  assert.equal(installs(m).length, 2, 'the clone and the one release')
  assert.equal(readFileSync(m.daemon, 'utf8'), `${listOf(m)}<!-- the person's line -->\n`)
  assert.equal(readFileSync(join(m.home, 'host.pid'), 'utf8'), served)

  // launchd was given the job from another file, or its file is gone: it is this home's all the same.
  const loaded = readFileSync(m.job, 'utf8')
  const list = readFileSync(m.daemon, 'utf8')
  for (const [from, arrange] of [
    ['/srv/elsewhere.plist', () => writeFileSync(m.job, loaded.replace(`path = ${m.daemon}`, 'path = /srv/elsewhere.plist'))],
    [m.daemon, () => (writeFileSync(m.job, loaded), rmSync(m.daemon))],
  ] as [string, () => void][]) {
    arrange()
    const own = await install(m)
    assert.equal(own.status, 0, own.stderr)
    assert.ok(own.stderr.includes(`the launchd job system/system-host (loaded from ${from}) is there; it is left as it is`), own.stderr)
    assert.equal(readFileSync(join(m.home, 'host.pid'), 'utf8'), served)
  }
  // A loaded job whose list is not whole would be gone at the next start of the Mac, also one that launchd was given from another file.
  writeFileSync(m.daemon, list.slice(0, list.indexOf('</plist>')))
  for (const text of [loaded, loaded.replace(`path = ${m.daemon}`, 'path = /srv/elsewhere.plist')]) {
    writeFileSync(m.job, text)
    const cut = await install(m)
    assert.equal(cut.status, 1, cut.stderr)
    assert.ok(cut.stderr.includes(`${m.daemon} is not whole`), cut.stderr)
    assert.deepEqual(rootCommands(cut.stderr), ['sudo launchctl bootout system/system-host', `sudo rm ${m.daemon}`])
  }
  writeFileSync(m.job, loaded)
  writeFileSync(m.daemon, list)

  // Its Host ended and launchd is about to start it again. The script's wait is cut to 2 seconds.
  process.kill(Number(served), 'SIGTERM')
  while (alive(Number(served))) await new Promise((done) => setTimeout(done, 50))
  const pause = await install(m, [], m.text.replace('SECONDS + 60', 'SECONDS + 2'))
  assert.equal(pause.status, 1, pause.stderr)
  assert.doesNotMatch(pause.stderr, /To start it|systemctl/)
  assert.ok(pause.stderr.includes(`${m.home}/logs/host.err.log has the reason of a crash`), pause.stderr)

  // Its operator unloaded the job.
  rmSync(m.job)
  const stopped = await install(m)
  assert.equal(stopped.status, 1, stopped.stderr)
  assert.ok(stopped.stderr.includes(`To start it: sudo launchctl bootstrap system ${m.daemon}\n`), stopped.stderr)
  assert.match(stopped.stderr, moved)

  // Its operator removed the list too: the home has served, so the commands are named and nothing is written.
  rmSync(m.daemon)
  writeFileSync(join(m.home, 'state.sqlite'), 'store')
  const removed = await install(m)
  assert.equal(removed.status, 1, removed.stderr)
  assert.match(removed.stderr, /has served before[^]*install\.md#by-hand/)
  assert.match(removed.stderr, moved)
  assert.equal(existsSync(join(m.home, 'system-host.plist')), false)
  assert.doesNotMatch(m.called().slice(before), loads)
  assert.doesNotMatch(m.called(), /^curl.*\n[^]*^curl/m)
  assert.doesNotMatch(m.called(), absentCalled)
  const named = removed.stderr
    .split('\n')
    .filter((line) => line.startsWith('  '))
    .join('\n')
  const forRoot = named
    .split('\n')
    .filter((line) => line.includes('sudo '))
    .join('\n')
  const paste = (text = named) => spawnSync('/bin/bash', ['-c', text], { env: m.env, input: 'y\n', encoding: 'utf8', timeout: 60_000 })
  // Another Host's list came there in the meantime.
  writeFileSync(m.daemon, 'of another Host')
  for (const text of [named, forRoot]) {
    const late = paste(text)
    assert.equal(late.status, 1, late.stderr)
    assert.equal(readFileSync(m.daemon, 'utf8'), 'of another Host')
    assert.equal(existsSync(m.job), false, 'nothing is loaded')
    assert.doesNotMatch(m.called().slice(before), loads)
  }
  rmSync(m.daemon)
  const pasted = paste()
  assert.equal(pasted.status, 0, pasted.stderr)
  assert.ok(alive(Number(readFileSync(join(m.home, 'host.pid'), 'utf8'))))
})

test('on macOS an install that may not become root stops with the commands for an administrator, and is finished by a second run', {
  timeout: 300_000,
}, async (t) => {
  // A path that a shell and a property list both have to quote.
  const m = machine(t, { mac: true, at: "a <home> & more's" })
  // A `unit` that ends well on a full disk leaves part of the text, and nobody is asked to load it.
  const cutUnit = (text: string) => text.replace('\n', '\n[ "$1" != unit ] || { echo \'<plist>\'; exit 0; }\n')
  writeFileSync(join(m.home, 'no-unit'), '')
  assert.equal((await install(m)).status, 1)
  rmSync(join(m.home, 'no-unit'))
  const whole = readFileSync(launcher(m), 'utf8')
  writeFileSync(launcher(m), cutUnit(whole))
  const cut = await install(m)
  assert.match(cut.stderr, /could not be written whole/)
  assert.doesNotMatch(cut.stderr, asked)
  assert.deepEqual(
    readdirSync(m.home).filter((name) => name.startsWith('system-host.plist')),
    [],
  )
  writeFileSync(launcher(m), whole)

  const silent = await install(m)
  assert.equal(silent.status, 1, silent.stderr)
  assert.match(silent.stderr, /installed and not started\. An administrator can run them from any account and directory; then run this command again/)
  const commands = rootCommands(silent.stderr)
  assert.equal(commands.length, 1, silent.stderr)
  for (const answer of ['n', '']) {
    const refused = await onTerminal(m, answer)
    assert.equal(refused.status, 1, refused.output)
    assert.deepEqual(rootCommands(refused.output.replaceAll('\r', '')), commands)
  }
  assert.doesNotMatch(m.called(), loads)

  // An account without sudo. The commands stand after what sudo said, too.
  const sudo = readFileSync(join(m.bin, 'sudo'), 'utf8')
  m.standIn('sudo', "echo 'system is not in the sudoers file.' >&2; exit 1")
  const failed = await onTerminal(m, 'y')
  assert.equal(failed.status, 1, failed.output)
  assert.deepEqual(rootCommands(failed.output.replaceAll('\r', '').split('not in the sudoers file.')[1]!), commands)
  assert.doesNotMatch(failed.output, /this failed/, 'sudo has said why, and the whole line is printed after it')
  assert.equal(m.called().match(/^sudo/gm)?.length, 1, 'nothing runs after the command that failed')
  assert.equal(existsSync(m.daemon), false)

  // The list got to its place and launchd refused it: the printed install would now refuse its own list.
  m.standIn('sudo', `[ "$1" != launchctl ] || { echo 'Bootstrap failed: 5: Input/output error' >&2; exit 5; }\n${sudo.split('\n').slice(2).join('\n')}`)
  const unloaded = await onTerminal(m, 'y')
  assert.equal(unloaded.status, 1, unloaded.output)
  const left = unloaded.output.replaceAll('\r', '').split('Input/output error')[1]!
  assert.deepEqual(rootCommands(left), [`sudo launchctl bootstrap system ${m.daemon}`])
  assert.doesNotMatch(left, /sudo install/)
  assert.equal(readFileSync(m.daemon, 'utf8'), readFileSync(join(m.home, 'system-host.plist'), 'utf8'))
  rmSync(m.daemon)
  writeFileSync(join(m.bin, 'sudo'), sudo)

  // Another account's Host got its list there after this run looked: neither a y nor what is printed, pasted whole, replaces it or loads a job.
  const theirs = join(m.dir, 'theirs.plist')
  writeFileSync(theirs, 'of another Host')
  writeFileSync(launcher(m), whole.replace('\n', `\n[ "$1" != unit ] || cp '${theirs}' '${m.daemon}'\n`))
  const asking = m.called().length
  const late = await onTerminal(m, 'y')
  assert.equal(late.status, 1, late.output)
  const again = rootCommands(late.output.replaceAll('\r', '').split('was not replaced\n').at(-1)!)
  assert.deepEqual(again, commands)
  const printed = spawnSync('/bin/bash', ['-c', again.join('\n')], {
    env: { ...m.env, HOME: '/', SYSTEM_HOME: '' },
    cwd: '/',
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.notEqual(printed.status, 0)
  for (const said of [late.output, printed.stderr]) assert.ok(said.includes(`${m.daemon} is there already: it was not replaced`), said)
  assert.equal(readFileSync(m.daemon, 'utf8'), 'of another Host')
  assert.doesNotMatch(m.called().slice(asking), loads)
  rmSync(m.daemon)
  writeFileSync(launcher(m), whole)

  // The copy was cut off, as on a full disk: at its start, before it names the Host, and before its end.
  const text = readFileSync(join(m.home, 'system-host.plist'), 'utf8')
  for (const end of [0, text.indexOf('<key>ProgramArguments'), text.indexOf('</plist>')]) {
    writeFileSync(m.daemon, text.slice(0, end))
    const half = await install(m)
    assert.equal(half.status, 1, half.stderr)
    assert.ok(half.stderr.includes(`${m.daemon} is not whole`), half.stderr)
    assert.doesNotMatch(half.stderr, /another Host|To start it/)
    assert.deepEqual(rootCommands(half.stderr), [`sudo rm ${m.daemon}`])
    assert.equal(readFileSync(m.daemon, 'utf8'), text.slice(0, end))
    assert.equal(spawnSync('/bin/bash', ['-c', rootCommands(half.stderr)[0]!], { env: m.env, timeout: 60_000 }).status, 0)
    assert.equal(existsSync(m.daemon), false)
  }

  const done = await finish(m)
  assert.equal(done.status, 0, done.stderr)
  assert.equal(installs(m).length, 2, 'the clone and the one release')
  assert.doesNotMatch(m.called(), /^curl/m)
  assert.equal(existsSync(join(m.home, 'system-host.plist')), false)
})

test('on macOS launchd loads the list that was shown, and none that was refused, names no account or names root', { timeout: 300_000 }, async (t) => {
  const m = machine(t, { mac: true })
  const line = rootCommands((await install(m)).stderr)[0]!
  const file = join(m.home, 'system-host.plist')
  const list = readFileSync(file, 'utf8')
  const administrator = (input: string) =>
    spawnSync('/bin/bash', ['-c', line], { env: { ...m.env, HOME: '/', SYSTEM_HOME: '' }, cwd: '/', input, encoding: 'utf8', timeout: 60_000 })
  const user = `<string>${userInfo().username}</string>`
  // A step before the question fails: an access list that stays on the copy, or a list that is not shown.
  for (const step of ['/bin/chmod', 'plutil -p']) {
    writeFileSync(`${m.job}.fail`, step)
    const stopped = administrator('y\n')
    assert.notEqual(stopped.status, 0, step)
    assert.ok(stopped.stderr.includes(`sudo: it failed: ${step}`), stopped.stderr)
    assert.doesNotMatch(stopped.stdout + stopped.stderr, /Type y/, step)
    assert.equal(existsSync(m.daemon), false, step)
    assert.equal(existsSync(m.job), false, step)
  }
  rmSync(`${m.job}.fail`)

  for (const [text, input, said] of [
    [list.replace(`<key>UserName</key>\n  ${user}`, ''), 'y\n', /names no ordinary account/],
    [list.replace(user, '<string>root</string>'), 'y\n', /names no ordinary account/],
    // An option of `id`, which would answer for the administrator.
    [list.replace(user, '<string>-r</string>'), 'y\n', /names no ordinary account/],
    // The number of an account is no name for launchd.
    [list.replace(user, `<integer>${userInfo().uid}</integer>`), 'y\n', /names no ordinary account/],
    // What would clear the screen of whoever looks.
    [list.replace(user, `${user}<!-- \x1b[2J -->`), 'n\n', /<!-- \^\[\[2J -->/],
    // The question names the account that was checked, which a line drawn by a key of the list cannot.
    [list, 'n\n', new RegExp(`which runs as ${userInfo().username}\\? Type y: the answer was not y: nothing was loaded`)],
    [list, '', /Type y: /],
  ] as const) {
    writeFileSync(file, text)
    const refused = administrator(input)
    assert.notEqual(refused.status, 0)
    assert.match(refused.stdout + refused.stderr, said, text)
    assert.equal(existsSync(m.daemon), false, 'no list stays where the next start of the Mac loads it')
    assert.equal(existsSync(m.job), false, 'nothing is loaded')
  }

  // The second question gets no answer, and `read` leaves the y of the first, as bash 3.2 does after TMOUT.
  writeFileSync(file, list)
  const silent = `reads=0\nread() { if [[ $* == '-r answer' ]]; then reads=$((reads + 1)); [[ $reads != 2 ]] || return 1; fi; builtin read "$@"; }\n`
  const unanswered = await onTerminal(m, 'y', m.text.replace('{ main "$@"; }', `${silent}{ main "$@"; }`))
  assert.equal(unanswered.status, 1, unanswered.output)
  assert.match(unanswered.output, /the answer was not y: nothing was loaded/)
  assert.equal(existsSync(m.daemon), false)
  assert.equal(existsSync(m.job), false)

  // Another Host's list came there during the look.
  writeFileSync(file, list)
  writeFileSync(`${m.job}.after-copy`, `echo 'of another Host' > '${m.daemon}'\n`)
  const late = administrator('y\n')
  assert.notEqual(late.status, 0)
  assert.ok(late.stderr.includes('is there already: it was not replaced'), late.stderr)
  assert.equal(readFileSync(m.daemon, 'utf8'), 'of another Host\n')
  assert.equal(existsSync(m.job), false)
  rmSync(m.daemon)

  // The account of the Host puts another list in its home once the copy is made.
  writeFileSync(`${m.job}.after-copy`, `echo swapped > '${file}'\n`)
  const loaded = administrator('Y\n')
  assert.equal(loaded.status, 0, loaded.stderr)
  assert.equal(readFileSync(file, 'utf8'), 'swapped\n')
  assert.ok(loaded.stdout.includes(list), 'the copy is shown')
  assert.equal(readFileSync(m.daemon, 'utf8'), list)
  assert.ok(readFileSync(m.job, 'utf8').includes(launcher(m).replace('bin/system', 'current/packages/host/bin/host.ts')))
})

test('on macOS a property list or a job of another Host is left alone and named', { timeout: 300_000 }, async (t) => {
  const m = machine(t, { mac: true })
  // The path of the other home ends as that of this one does.
  const other = `/Volumes/old${m.home}/current/packages/host/bin/host.ts`
  const list = plistText({ node: '/usr/bin/node', launcher: other, path: '/usr/bin', user: 'other', logs: '/srv/logs' })
  const job = (path: string, program: string) =>
    `system/system-host = {\n\tactive count = 1\n\tpath = ${path}\n\tstate = running\n\n\targuments = {\n\t\t/usr/bin/node\n\t\t${program}\n\t\tserve\n\t}\n}\n`
  const before = tree(m.user)
  const own = list.replace(other, join(m.home, 'current', 'packages', 'host', 'bin', 'host.ts'))
  // The list; a job whose list is gone or not whole; and a job from elsewhere beside a list of this home.
  for (const [name, put] of [
    [m.daemon, { [m.daemon]: list }],
    [m.daemon, { [m.job]: job(m.daemon, other) }],
    [m.daemon, { [m.daemon]: list.slice(0, 200), [m.job]: job(m.daemon, other) }],
    ['/srv/other.plist', { [m.daemon]: own, [m.job]: job('/srv/other.plist', other) }],
  ] as [string, Record<string, string>][]) {
    for (const [path, text] of Object.entries(put)) writeFileSync(path, text)
    const run = await install(m)
    assert.equal(run.status, 1, run.stderr)
    assert.ok(run.stderr.includes(name) && run.stderr.includes(`runs another Host, not the install in ${m.home}: /usr/bin/node ${other} serve`), run.stderr)
    for (const [path, text] of Object.entries(put)) {
      assert.equal(readFileSync(path, 'utf8'), text)
      rmSync(path)
    }
  }
  // A list that this user cannot read, and one in the binary form, are not said to be cut.
  for (const [text, mode] of [
    [list, 0o000],
    ['bplist00', 0o644],
  ] as const) {
    writeFileSync(m.daemon, text)
    chmodSync(m.daemon, mode)
    const run = await install(m)
    assert.ok(run.stderr.includes(`runs another Host, not the install in ${m.home}: it names no command`), run.stderr)
    rmSync(m.daemon)
  }
  assert.deepEqual(tree(m.user), before)
  assert.doesNotMatch(m.called(), /^(curl|sudo|launchctl bootstrap)/m)
})

test('on macOS the Node is that of the processor, also under Rosetta, and one whose checksum differs is not unpacked', async (t) => {
  // Each on a macOS that this Node runs on, the least one first.
  for (const [machineName, sysctl, arch, version] of [
    ['arm64', 'echo 1', 'arm64', '13.5'],
    ['x86_64', 'exit 1', 'x64', '14.0'],
    ['x86_64', 'echo 1', 'arm64', '26.7.3'],
  ] as const) {
    const m = machine(t, { node: false, mac: true })
    m.standIn('uname', `[ "$1" = -s ] && echo Darwin || echo ${machineName}`)
    m.standIn('sysctl', sysctl)
    m.standIn('sw_vers', `echo ${version}`)
    const run = await install(m)
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, /checksum.*differs/)
    assert.ok(m.called().includes(`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-darwin-${arch}.tar.gz\n`), m.called())
    assert.deepEqual(readdirSync(join(m.home, 'node')), [])
  }
})
