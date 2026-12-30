/**
 * `scripts/reopen-remote-control.sh` on a scratch HOME and SYSTEM_HOME. Each version of `claude` is a copy of bash, so
 * `claude remote-control` runs the file `remote-control` of its directory. `tmux` and `pgrep` are stand-ins: the script
 * is shown the processes of the test alone, so no break of it can reach another one.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

const script = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'reopen-remote-control.sh')
const linux = { timeout: 120_000, skip: process.platform !== 'linux' && 'the script reads /proc: Linux only' }

/** An old server has `OLD` set and ends on SIGINT, but in a directory with `.deaf`. A new one ends at once with `.down`, soon after with `.dies`; with `.twice` it is two. */
const server = `
[ -n "$OLD" ] || { [ ! -e .down ] || exit 1; echo $$ >> "$PIDS"; [ ! -e .dies ] || { /bin/sleep 2; exit 1; }; [ ! -e .twice ] || { ( export OLD=1; exec -a claude "$BASH" remote-control ) & echo $! >> "$PIDS"; echo $! > "$TMPDIR/second"; }; }
trap 'exit 0' INT
[ ! -e .deaf ] || trap '' INT
: > ".up.$$"
while :; do /bin/sleep 0.05; done
`

/**
 * It logs each call, runs the command of a new window in that window's directory, and prints with \`-P\` the process of the
 * window. With \`elsewhere\`, the command of the window fails and the same server is started by something else.
 */
const tmux = `#!/bin/bash
echo "$*" >> "$TMPDIR/tmux.log"
[ "$1" != has-session ] || { [ -e "$TMPDIR/session" ]; exit; }
[ ! -e "$TMPDIR/broken" ] || exit 1
: > "$TMPDIR/session"
case " $* " in *' -P '*) print=1 ;; esac
# tmux reads \`#{…}\` of -c as a format, here an empty one, and \`##\` as one \`#\`.
while [ $# -gt 1 ]; do
  [ "$1" != -c ] || { c=\${2//'##'/$'\\1'}; c=\${c//'#{x}'/}; cd "\${c//$'\\1'/#}"; }
  shift
done
/bin/sh -c "$1" </dev/null >/dev/null 2>&1 &
pane=$!
[ ! -e "$TMPDIR/elsewhere" ] || { /bin/sh -c true >/dev/null 2>&1 & pane=$!; }
[ -z "$print" ] || echo "$pane"
`

const alive = (pid: number) => {
  try {
    // A process that ended and is not yet reaped has an empty command line.
    return readFileSync(`/proc/${pid}/cmdline`).length > 0
  } catch {
    return false
  }
}

function machine(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-rc-')))
  const user = join(dir, 'user')
  const home = join(dir, 'system home')
  const bin = join(dir, 'bin')
  const pids = join(dir, 'pids')
  const versions = join(user, '.local', 'share', 'claude', 'versions')
  const claude = join(user, '.local', 'bin', 'claude')
  for (const path of [home, bin, versions, dirname(claude)]) mkdirSync(path, { recursive: true })
  for (const version of ['1.0.0', '2.0.0']) copyFileSync('/bin/bash', join(versions, version))
  for (const version of ['1.0.0', '2.0.0']) chmodSync(join(versions, version), 0o755)
  symlinkSync(join(versions, '2.0.0'), claude)
  /** A program that the script finds before the one of the machine. */
  const standIn = (name: string, text: string) => writeFileSync(join(bin, name), text, { mode: 0o755 })
  standIn('tmux', tmux)
  standIn('pgrep', '#!/bin/sh\necho "$*" > "$TMPDIR/pgrep.log"\ncat "$PIDS"\n')
  writeFileSync(pids, '')
  const env = { HOME: user, SYSTEM_HOME: home, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: dir, PIDS: pids }
  const started = () => readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number)
  t.after(() => {
    for (const pid of started()) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const project = (name: string, mark?: '.deaf' | '.down' | '.dies' | '.twice') => {
    const path = join(dir, name)
    mkdirSync(path, { recursive: true })
    for (const file of ['remote-control', 'other']) writeFileSync(join(path, file), server)
    if (mark) writeFileSync(join(path, mark), '')
    return path
  }
  /** A process of the old version in `cwd` with the command line `name ...args`; by default a server. */
  const old = async (cwd: string, args = ['remote-control'], name = 'claude') => {
    const child = spawn(join(versions, '1.0.0'), args, { cwd, argv0: name, env: { ...env, OLD: '1' }, stdio: 'ignore' })
    writeFileSync(pids, `${child.pid}\n`, { flag: 'a' })
    for (const end = Date.now() + 60_000; !existsSync(join(cwd, `.up.${child.pid}`)); await wait(10)) assert.ok(Date.now() < end, `never up: ${cwd}`)
    return child.pid!
  }
  const list = (...lines: string[]) => writeFileSync(join(home, 'remote-control.txt'), lines.map((line) => `${line}\n`).join(''))
  const run = (args: string[] = [], seconds = 30, extra: Record<string, string> = {}) => {
    const { status, stdout, stderr } = spawnSync('/bin/bash', [script, ...args], {
      cwd: dir,
      env: { ...env, REOPEN_WAIT: String(seconds), ...extra },
      encoding: 'utf8',
      timeout: 90_000,
    })
    return { status, lines: `${stdout}${stderr}`.split('\n').filter(Boolean) }
  }
  /** The processes that now work in `cwd` on the installed version. */
  const reopened = (cwd: string) =>
    started().filter((pid) => alive(pid) && readlinkSync(`/proc/${pid}/exe`) === join(versions, '2.0.0') && readlinkSync(`/proc/${pid}/cwd`) === cwd)
  const calls = () => (existsSync(join(dir, 'tmux.log')) ? readFileSync(join(dir, 'tmux.log'), 'utf8') : '')
  return { dir, claude, standIn, project, old, list, run, reopened, calls }
}

describe('reopen-remote-control.sh', { concurrency: true }, () => {
  test('moves each listed project, one line each, and stops no other process', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one #{x}')
    const two = m.project('two')
    const first = await m.old(one)
    const others = [
      await m.old(one, ['other', 'remote-control']),
      await m.old(one, ['remote-control'], 'other-tool'),
      await m.old(m.project('one #{x}/inside')),
      await m.old(m.project('unlisted')),
    ]
    m.list(one, '', two)
    assert.deepEqual(m.run(), { status: 0, lines: [`${one}: reopened`, `${two}: reopened`] })
    assert.equal(alive(first), false)
    assert.equal(m.reopened(one).length, 1)
    assert.equal(m.reopened(two).length, 1)
    assert.deepEqual(others.map(alive), [true, true, true, true])
    // The search asks for the processes of this user alone.
    assert.equal(readFileSync(join(m.dir, 'pgrep.log'), 'utf8'), `-u ${process.getuid!()} -f remote-control\n`)
    assert.match(m.calls(), /^new-session -d -P -F #\{pane_pid\} -s claude-rc /m)
    assert.match(m.calls(), /^new-window -d -P -F #\{pane_pid\} -t =claude-rc: /m)
  })

  test('a server that does not stop is left running, and no later project is touched', linux, async (t) => {
    const m = machine(t)
    const deaf = m.project('deaf', '.deaf')
    const later = m.project('later')
    const pids = [await m.old(deaf), await m.old(later)]
    // The arguments stand instead of the list.
    m.list(later)
    assert.deepEqual(m.run([deaf, later], 1), { status: 1, lines: [`ERROR: ${deaf}: the server did not stop within 1 seconds`] })
    assert.deepEqual(pids.map(alive), [true, true])
    assert.equal(m.calls(), '')
  })

  test('two servers in one directory are both left, and no later project is touched', linux, async (t) => {
    const m = machine(t)
    const twice = m.project('twice')
    const later = m.project('later')
    const pids = [await m.old(twice), await m.old(twice), await m.old(later)]
    const { status, lines } = m.run([twice, later])
    assert.equal(status, 1)
    assert.match(lines.join('\n'), /^ERROR: .*twice: more than one server works there, processes \d+ \d+$/)
    assert.deepEqual(pids.map(alive), [true, true, true])
    assert.equal(m.calls(), '')
  })

  test('a new server that does not start, ends soon or is two ends the run before the next project', linux, async (t) => {
    const m = machine(t)
    const later = m.project('later')
    const pid = await m.old(later)
    for (const mark of ['.down', '.dies'] as const) {
      const broken = m.project(mark.slice(1), mark)
      assert.deepEqual(m.run([broken, later], 3), {
        status: 1,
        lines: [`ERROR: ${broken}: the window opened for it runs no server, see the tmux session claude-rc`],
      })
    }
    const twice = m.project('twice', '.twice')
    const two = [`ERROR: ${twice}: more than one new server runs there, see the tmux session claude-rc`]
    assert.deepEqual(m.run([twice, later], 3).lines, two)
    // Two at the first look count, also when one of them has ended by the second: the wait between them ends it.
    m.standIn(
      'sleep',
      `#!/bin/sh
# Half a minute at most: a second server that never comes must not leave this loop behind.
[ "$1" != 1 ] || { n=0; until [ -s "$TMPDIR/second" ] || [ $n -ge 600 ]; do n=$((n + 1)); /bin/sleep 0.05; done; }
[ "$1" != 3 ] || { p=$(cat "$TMPDIR/second"); kill -9 "$p"; while grep -q . "/proc/$p/cmdline" 2>/dev/null; do /bin/sleep 0.05; done; }
exec /bin/sleep "$1"
`,
    )
    rmSync(join(m.dir, 'second'))
    const again = m.project('again', '.twice')
    assert.deepEqual(m.run([again, later], 3).lines, [two[0]!.replace(twice, again)])
    assert.equal(alive(pid), true)
  })

  test('a server that something else started does not pass for the new one', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one')
    const later = m.project('later')
    const pid = await m.old(later)
    writeFileSync(join(m.dir, 'elsewhere'), '')
    assert.deepEqual(m.run([one, later], 3), { status: 1, lines: [`ERROR: ${one}: the window opened for it runs no server, see the tmux session claude-rc`] })
    assert.equal(alive(pid), true)
  })

  test('a window that tmux cannot open ends the run before the next project', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one')
    const later = m.project('later')
    const pids = [await m.old(one), await m.old(later)]
    writeFileSync(join(m.dir, 'broken'), '')
    assert.deepEqual(m.run([one, later]), { status: 1, lines: [`ERROR: ${one}: no tmux window could be opened`] })
    assert.deepEqual(pids.map(alive), [false, true])
  })

  test('a server that would archive its sessions, or whose options cannot be read, is left running', linux, async (t) => {
    const m = machine(t)
    const refused = (cwd: string, pid: number) => ({
      status: 1,
      lines: [`ERROR: ${cwd}: a stop of server ${pid} could archive its sessions: it runs with --no-create-session-in-dir, or its options cannot be read`],
    })
    const one = m.project('one')
    const pid = await m.old(one, ['remote-control', '--no-create-session-in-dir'])
    assert.deepEqual(m.run([one]), refused(one, pid))
    const two = m.project('two')
    const unread = await m.old(two)
    m.standIn('tr', '#!/bin/sh\nexit 1\n')
    assert.deepEqual(m.run([two]), refused(two, unread))
    assert.deepEqual([pid, unread].map(alive), [true, true])
    assert.equal(m.calls(), '')
  })

  test('without a project, every directory or an installed claude to start, nothing is stopped', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one')
    const pid = await m.old(one)
    assert.match(m.run().lines.join('\n'), /^ERROR: no project: .*remote-control\.txt$/)
    // A bad path is refused before an earlier project is touched.
    for (const path of ['one', join(m.dir, 'gone')]) assert.deepEqual(m.run([one, path]).lines, [`ERROR: ${path}: not an absolute path of a directory`])
    // The shell would drop the newline of this name, and so name `one`.
    const newline = m.project('one\n')
    assert.equal(m.run([newline]).lines.at(-1), ': cannot be resolved to one directory')
    // Not the installer's link, and links that lead to nothing, to a directory and to a file that cannot be run.
    const refused = [`ERROR: ${m.claude} is not a link to an installed program that can run: nothing was stopped`]
    const file = join(m.dir, 'file')
    writeFileSync(file, '#!/bin/sh\n', { mode: 0o644 })
    const inPlace = {
      'a program': () => writeFileSync(m.claude, '#!/bin/sh\n', { mode: 0o755 }),
      'a link to nothing': () => symlinkSync(join(m.dir, 'gone'), m.claude),
      'a link to a directory': () => symlinkSync(one, m.claude),
      'a link to a file that cannot be run': () => symlinkSync(file, m.claude),
    }
    for (const [what, put] of Object.entries(inPlace)) {
      rmSync(m.claude)
      put()
      assert.deepEqual(m.run([one]).lines, refused, what)
      assert.equal(alive(pid), true, what)
      assert.equal(m.calls(), '', what)
    }
  })

  test('on a system other than Linux it refuses with one line', { timeout: 30_000 }, () => {
    const { status, stdout, stderr } = spawnSync('/bin/bash', [script], {
      encoding: 'utf8',
      env: { OSTYPE: 'darwin24', HOME: '/nowhere', PATH: '/usr/bin:/bin' },
      timeout: 20_000,
    })
    assert.equal(status, 1)
    assert.equal(stdout + stderr, 'ERROR: this script reads /proc and runs on Linux alone: nothing was stopped\n')
  })
})
