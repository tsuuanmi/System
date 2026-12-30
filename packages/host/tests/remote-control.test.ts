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
[ -n "$OLD" ] || { [ ! -e .down ] || exit 1; echo $$ >> "$PIDS"; [ ! -e .dies ] || { /bin/sleep 2; exit 1; }; [ ! -e .twice ] || { ( export OLD=1; exec -a claude "$BASH" remote-control ) & echo $! >> "$PIDS"; }; }
trap 'exit 0' INT
[ ! -e .deaf ] || trap '' INT
: > ".up.$$"
while :; do /bin/sleep 0.05; done
`

/** It logs each call, and runs the command of a new window in that window's directory. */
const tmux = `#!/bin/bash
echo "$*" >> "$TMPDIR/tmux.log"
[ "$1" != has-session ] || { [ -e "$TMPDIR/session" ]; exit; }
[ ! -e "$TMPDIR/broken" ] || exit 1
: > "$TMPDIR/session"
# tmux reads \`#{…}\` of -c as a format, here an empty one, and \`##\` as one \`#\`.
while [ $# -gt 1 ]; do
  [ "$1" != -c ] || { c=\${2//'##'/$'\\1'}; c=\${c//'#{x}'/}; cd "\${c//$'\\1'/#}"; }
  shift
done
/bin/sh -c "$1" </dev/null >/dev/null 2>&1 &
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
  writeFileSync(join(bin, 'tmux'), tmux)
  writeFileSync(join(bin, 'pgrep'), '#!/bin/sh\necho "$*" > "$TMPDIR/pgrep.log"\ncat "$PIDS"\n')
  for (const name of ['tmux', 'pgrep']) chmodSync(join(bin, name), 0o755)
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
    const { status, stdout } = spawnSync('/bin/bash', [script, ...args], {
      cwd: dir,
      env: { ...env, REOPEN_WAIT: String(seconds), ...extra },
      encoding: 'utf8',
      timeout: 90_000,
    })
    return { status, lines: stdout.split('\n').filter(Boolean) }
  }
  /** The processes that now work in `cwd` on the installed version. */
  const reopened = (cwd: string) =>
    started().filter((pid) => alive(pid) && readlinkSync(`/proc/${pid}/exe`) === join(versions, '2.0.0') && readlinkSync(`/proc/${pid}/cwd`) === cwd)
  const calls = () => (existsSync(join(dir, 'tmux.log')) ? readFileSync(join(dir, 'tmux.log'), 'utf8') : '')
  return { dir, claude, project, old, list, run, reopened, calls }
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
    assert.match(m.calls(), /^new-session -d -s claude-rc /m)
    assert.match(m.calls(), /^new-window -d -t =claude-rc: /m)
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
      assert.deepEqual(m.run([broken, later], 3), { status: 1, lines: [`ERROR: ${broken}: no new server runs there, see the tmux session claude-rc`] })
    }
    const twice = m.project('twice', '.twice')
    assert.deepEqual(m.run([twice, later], 3).lines, [`ERROR: ${twice}: more than one new server runs there, see the tmux session claude-rc`])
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

  test('a server that would archive its sessions is left running', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one')
    const pid = await m.old(one, ['remote-control', '--no-create-session-in-dir'])
    assert.deepEqual(m.run([one]).lines, [`ERROR: ${one}: the server ${pid} runs with --no-create-session-in-dir, and a stop would archive its sessions`])
    assert.equal(alive(pid), true)
    assert.equal(m.calls(), '')
  })

  test('without Linux, a project, every directory or a claude to start, nothing is stopped', linux, async (t) => {
    const m = machine(t)
    const one = m.project('one')
    const pid = await m.old(one)
    assert.match(m.run().lines.join('\n'), /^ERROR: no project: .*remote-control\.txt$/)
    // A bad path is refused before an earlier project is touched.
    for (const path of ['one', join(m.dir, 'gone')]) assert.deepEqual(m.run([one, path]).lines, [`ERROR: ${path}: not an absolute path of a directory`])
    assert.deepEqual(m.run([one], 30, { OSTYPE: 'darwin24' }).lines, ['ERROR: this script reads /proc and runs on Linux alone: nothing was stopped'])
    rmSync(m.claude)
    assert.deepEqual(m.run([one]).lines, [`ERROR: ${m.claude} cannot be run: nothing was stopped`])
    assert.equal(alive(pid), true)
    assert.equal(m.calls(), '')
  })
})
