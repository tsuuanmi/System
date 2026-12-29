/**
 * `scripts/reopen-remote-control.sh` on a scratch HOME and SYSTEM_HOME. Each version of `claude` is a copy of bash, so
 * `claude remote-control` runs the stand-in server, the file `remote-control` of its directory. `tmux` is a stand-in
 * whose panes are processes of this test. The script's search also reads the other processes of the machine.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

const script = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'reopen-remote-control.sh')
const linux = { timeout: 600_000, skip: process.platform !== 'linux' && 'the script reads /proc: Linux only' }

/**
 * An old server starts no session of its own unless asked; a new one takes over the record of its directory. With
 * `.returns`, an old one ends only once the second server is up: in the middle of its `exec` it has no command line.
 */
const server = `
trap 'if [ -e .returns ] && [ -n "$OLD" ]; then ( exec -a claude "$BASH" remote-control ) >/dev/null 2>&1 & echo $! >> "$PIDS"; until [ -e ".up.$!" ]; do /bin/sleep 0.05; done; fi; grep -qF "\\"$PWD\\"" "$HOME"/.local/share/claude-backup/*/*.json 2>/dev/null && echo copied > .signalled || echo uncopied > .signalled; exit 0' INT
# A server in a pane begins once the script has waited for it once, so it is never there at the first look.
[ -n "$OLD" ] || until [ -e "$TMPDIR/go" ]; do /bin/sleep 0.01; done
if [ -z "$OLD" ] && [ ! -e .deaf ]; then
  [ -e .down ] && { : > "$TMPDIR/opened"; exit 1; }
  rec=$(cat .record)
  stat=$(< /proc/$$/stat); read -r -a stat <<< "\${stat##*) }"
  # One \`sed -i\` replaces the file once: the script reads the old record or the finished one. The threads stay under
  # another prefix; with .park, the open ones are then suspended and the suspended ones gone.
  edit=(-e "s/\\"pid\\":[0-9]*/\\"pid\\":$$/; s/\\"procStart\\":\\"[0-9]*\\"/\\"procStart\\":\\"\${stat[19]}\\"/" -e 's/session_/cse_/g')
  [ -e .park ] && edit+=(-e 's/"projectThreadSessionIds":\\(\\[[^]]*\\]\\),"parkedProjectThreadSessionIds":\\[[^]]*\\]/"projectThreadSessionIds":[],"parkedProjectThreadSessionIds":\\1/')
  [ -e .drop ] && edit+=(-e 's/"projectThreadSessionIds":\\[[^]]*\\]/"projectThreadSessionIds":[]/')
  [ -e .silent ] && edit+=(-e "s/\\"pid\\":[0-9]*/\\"pid\\":0/")
  # Named before the record shows this process: the script reads a record that does, and the name is then there.
  [ -e .ends ] && echo $$ > "$TMPDIR/ending"
  [ -f "$rec" ] && sed -i "\${edit[@]}" "$rec"
  echo 'Connected · stand-in'
fi
[ -e .sessions ] && { /bin/sleep 600 >/dev/null 2>&1 & echo $! >> "$PIDS"; }
[ -n "$OLD" ] && [ -e .stays ] && trap '' INT
mkfifo ".wait.$$"; exec 7<>".wait.$$"
: > ".up.$$"
[ -n "$OLD" ] || : > "$TMPDIR/opened"
while :; do read -r -t 600 -u 7; done
`

/**
 * The subcommands the script uses; anything else is refused. It is a shell script so that a call costs little. The
 * directory `$TMUX_STATE` holds one directory for each pane. A pane's process gets no SYSTEM_HOME, as a tmux server that
 * already ran would give none, and runs with job control, so that it has a group of its own and takes SIGINT.
 */
const tmux = String.raw`#!/bin/bash
S=$TMUX_STATE utf8= name= t= c= P= p= k= words=()
[ "$1" = -u ] && utf8=1 && shift
command=$1; shift
while [ $# -gt 0 ]; do
  case $1 in
    -t) t=$2; shift ;;
    -n) name=$2; shift ;;
    -c) c=$2; shift ;;
    -x | -y | -F | -S) shift ;;
    -s) [ $command = list-panes ] || shift ;;
    -P) P=1 ;;
    -p) p=1 ;;
    -k) k=1 ;;
    -*) ;;
    *) words+=("$1") ;;
  esac
  shift
done
# A single '#' with what follows it is a format, '##' is one '#'.
c=$__{c//'##'/$'\1'} c=$__{c//'#'?/} c=$__{c//$'\1'/'#'}
# Without -u, in a locale that is not UTF-8, tmux writes '_' for what is outside ASCII.
shown() { if [ "$utf8" ]; then printf '%s\n' "$1"; else local LC_ALL=C; printf '%s\n' "$__{1//[^[:print:][:space:]]/_}"; fi; }
pane() { d=$S/$__{t#%}; [[ $t == %* && -d $d ]] || exit 1; }
start() { # in pane directory $1, run $2
  case $2 in *' remote-control; '*) rm -f "$TMPDIR/go" "$TMPDIR/opened"; echo > "$TMPDIR/opening" ;; esac
  set -m
  ( cd "$__{c:-.}" && exec env -u SYSTEM_HOME /bin/sh -c "$2" ) </dev/null >>"$1/log" 2>&1 9>&- &
  echo $! > "$1/pid"; echo -$! >> "$PIDS"
}
open() { # a new pane of window $1 that runs $2
  local n=0
  while [ -e "$S/$n" ]; do n=$((n + 1)); done
  mkdir "$S/$n"; echo "$1" > "$S/$n/window"; : > "$S/$n/rc"
  start "$S/$n" "$2"
  [ -z "$P" ] || echo "%$n"
}
case $command in
  has-session) [ -e "$S/session" ] ;;
  new-session) [ ! -e "$S/session" ] || exit 1; mkdir -p "$S"; : > "$S/session"; open "$name" "$__{words[0]}" ;;
  new-window) [ -e "$S/session" ] || exit 1; open "$name" "$__{words[0]}" ;;
  split-window) grep -qx rc "$S"/*/window || exit 1; open rc "$__{words[0]}" ;;
  respawn-pane)
    pane; [ "$k" ] || exit 1
    kill -KILL -- "-$(< "$d/pid")" 2>/dev/null
    # What a pane showed before its last respawn is its history: kept until cleared.
    wc -c < "$d/log" > "$d/from"; rm -f "$d/cleared"
    start "$d" "$__{words[0]}" ;;
  clear-history) pane; : > "$d/cleared" ;;
  list-panes) for n in {0..99}; do [ ! -d "$S/$n" ] || shown "%$n $(< "$S/$n/pid") $(< "$S/$n/rc")"; done ;;
  list-windows) cat "$S"/*/window 2>/dev/null ;;
  set-option) if [ "$p" ]; then pane; printf '%s\n' "$__{words[1]}" > "$d/rc"; fi ;;
  capture-pane) pane; from=0; [ ! -e "$d/cleared" ] || from=$(< "$d/from"); shown "$(tail -c +$((from + 1)) "$d/log")" ;;
  display-message) pane; cat "$d/pid" ;;
  select-layout | select-window | resize-window | attach | switch-client) ;;
  *) exit 1 ;;
esac
`.replaceAll('$__{', '${')

/**
 * The `python3` of the script is one process for each test, since most of the time of a run went into starts of it: it
 * forks for each call, which runs the program of `-c` in the directory and with the output of its caller.
 */
const python = `
import glob, json, os, re, signal, sys, traceback
signal.signal(signal.SIGCHLD, signal.SIG_IGN)
root = os.environ['TMPDIR'] + '/python'
calls = os.fdopen(os.open(root, os.O_RDWR), 'r')
while True:
    pid = calls.readline().strip()
    if os.fork(): continue
    status = 1
    try:
        for fd, its in ((1, 3), (2, 2)): os.dup2(os.open('/proc/%s/fd/%d' % (pid, its), os.O_WRONLY | os.O_APPEND), fd)
        cwd, option, program, *args = map(os.fsdecode, open('%s.%s.args' % (root, pid), 'rb').read().split(b'\\0')[:-1])
        assert option == '-c', option
        os.chdir(cwd)
        sys.argv = ['-c', *args]
        exec(compile(program, '<string>', 'exec'), {'__name__': '__main__'})
        status = 0
    except SystemExit as end: status = end.code or 0
    except BaseException: traceback.print_exc()
    for out in (sys.stdout, sys.stderr): out.flush()
    open('%s.%s' % (root, pid), 'w').write('%s\\n' % status)
    os._exit(0)
`

const pose = `
import ctypes, sys, time
fields = open('/proc/self/stat').read().rsplit(')', 1)[1].split()
start, end = int(fields[45]), int(fields[46])
data = b''.join(a.encode() + b'\\0' for a in sys.argv[1:-1])
ctypes.memset(start, 0, end - start)
ctypes.memmove(start, data, len(data))
time.sleep(600)
`

const alive = (pid: number) => {
  try {
    // A process that ended and is not yet reaped has an empty command line.
    return readFileSync(`/proc/${pid}/cmdline`).length > 0
  } catch {
    return false
  }
}

/** Field 22 of the process's `stat`, or 0 for a process that is not there. */
const startOf = (pid: number) => {
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ')[19]!
  } catch {
    return '0'
  }
}

async function until(done: () => boolean, what: string) {
  for (const end = Date.now() + 120_000; Date.now() < end; await wait(10)) if (done()) return
  assert.fail(`never ${what}`)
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
  for (const version of ['1.0.0', '2.0.0']) {
    copyFileSync('/bin/bash', join(versions, version))
    chmodSync(join(versions, version), 0o755)
  }
  symlinkSync(join(versions, '2.0.0'), claude)
  writeFileSync(join(bin, 'tmux'), tmux)
  // The script waits a second at a time. Each wait is counted, and the first one ends what `starting` names,
  // and returns only once that process is gone: until then its shell still has a child. The second wait after a pane was
  // given a server lets it begin, and returns once it is up: the rounds of a run do not depend on the load of the machine.
  writeFileSync(
    join(bin, 'sleep'),
    `#!/bin/sh
echo >> "$TMPDIR/sleeps"
if [ -f "$TMPDIR/starting" ]; then
  c=$(cat "$TMPDIR/starting"); rm "$TMPDIR/starting"; kill "$c"
  while kill -0 "$c" 2>/dev/null; do /bin/sleep 0.01; done
fi
if [ -f "$TMPDIR/opening" ]; then mv "$TMPDIR/opening" "$TMPDIR/waited"
elif [ -f "$TMPDIR/waited" ]; then
  rm "$TMPDIR/waited"; : > "$TMPDIR/go"
  # Not beyond the test: its directory goes with it.
  while [ -d "$TMPDIR" ] && [ ! -e "$TMPDIR/opened" ]; do /bin/sleep 0.01; done
fi
exec /bin/sleep 0.02
`,
  )
  // The script reads the copy of a record only after it has seen the new server ready.
  writeFileSync(
    join(bin, 'python3'),
    `#!/bin/bash
case "$*" in *claude-backup*)
  if [ -f "$TMPDIR/ending" ]; then
    p=$(cat "$TMPDIR/ending"); rm "$TMPDIR/ending"; kill -9 "$p"
    while grep -q . "/proc/$p/cmdline" 2>/dev/null; do /bin/sleep 0.05; done
  fi ;;
esac
call=$TMPDIR/python.$$
mkfifo "$call" 2>/dev/null; printf '%s\\0' "$PWD" "$@" > "$call.args"
# While \`echo\` writes, the output of this shell is the pipe itself: 3 stays that of the caller.
exec 3>&1; echo $$ > "$TMPDIR/python"; read -r -t 240 status <> "$call"; exit "$status"
`,
  )
  for (const name of ['tmux', 'sleep', 'python3']) chmodSync(join(bin, name), 0o755)
  writeFileSync(pids, '')
  // `run` is what the script starts in a pane of its own session.
  const state = join(dir, 'tmux')
  mkdirSync(state)
  writeFileSync(join(state, 'session'), '')
  const env = { HOME: user, SYSTEM_HOME: home, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: dir, TMUX_STATE: state, PIDS: pids }
  t.after(() => {
    for (const pid of readFileSync(pids, 'utf8').split('\n').filter(Boolean)) {
      try {
        process.kill(Number(pid), 'SIGKILL')
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true })
  })
  assert.equal(spawnSync('mkfifo', [join(dir, 'python')]).status, 0)
  writeFileSync(pids, `${spawn('/usr/bin/python3', ['-c', python], { cwd: dir, env, stdio: 'ignore' }).pid}\n`)
  const list = (...dirs: string[]) => writeFileSync(join(home, 'remote-control.txt'), dirs.map((path) => `${path}\n`).join(''))
  const record = (path: string) => join(user, '.claude', 'projects', path.replace(/[^a-zA-Z0-9]/g, '-'), 'bridge-pointer.json')
  const project = (name: string) => {
    const path = join(dir, name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'remote-control'), server)
    writeFileSync(join(path, '.record'), record(path))
    return path
  }
  /** A process of the test in `cwd`, ended with it. */
  const started = (command: string, args: string[], cwd: string, argv0?: string) => {
    const child = spawn(command, args, { cwd, argv0, env: { ...env, OLD: '1' }, stdio: 'ignore' })
    writeFileSync(pids, `${child.pid}\n`, { flag: 'a' })
    return child.pid!
  }
  const old = async (path: string, { version = '1.0.0', args = [] as string[] } = {}) => {
    const pid = started(join(versions, version), ['remote-control', ...args], path, 'claude')
    await until(() => existsSync(join(path, `.up.${pid}`)), `up: ${path}`)
    return pid
  }
  /** A process that only shows the command line `argv`: it writes it over its own, which a long last argument makes room for. */
  const posing = async (path: string, argv: string[]) => {
    const pid = started('/usr/bin/python3', ['-c', pose, ...argv, 'x'.repeat(500)], path)
    await until(() => readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith(`${argv.join('\0')}\0\0`), 'posing')
    return pid
  }
  /** A record as Claude Code writes it: an empty list is left out, and `procStart` with `pid` names one process. */
  const remember = (
    path: string,
    pid: number,
    { open = ['session_01OpenThreadAAAAAAAA'], parked = ['cse_01ParkedThreadBBBBBBBB'], hours = 0, dir = path, procStart = startOf(pid) } = {},
  ) => {
    mkdirSync(dirname(record(path)), { recursive: true })
    writeFileSync(
      record(path),
      JSON.stringify({
        pid,
        procStart,
        dir,
        ...(open.length ? { projectThreadSessionIds: open } : {}),
        ...(parked.length ? { parkedProjectThreadSessionIds: parked } : {}),
      }),
    )
    const then = new Date(Date.now() - hours * 3_600_000)
    utimesSync(record(path), then, then)
  }
  const run = (args = ['run'], extra: Record<string, string> = {}): Promise<{ status: number | null; output: string }> => {
    // A file, since what Node makes for a pipe is a socket, which the process of `python` cannot open.
    const output = join(dir, 'output')
    writeFileSync(output, '')
    const to = openSync(output, 'a')
    const child = spawn('/bin/bash', [script, ...args], {
      cwd: dir,
      env: { ...env, ...extra },
      stdio: ['ignore', to, to],
      timeout: 240_000,
      killSignal: 'SIGKILL',
    })
    closeSync(to)
    return new Promise((done) => child.on('close', (status) => done({ status, output: readFileSync(output, 'utf8') })))
  }
  const file = (pane: number, name: string) => join(state, String(pane), name)
  const panes = () =>
    (existsSync(state)
      ? readdirSync(state)
          .filter((name) => name !== 'session')
          .map(Number)
          .sort((a, b) => a - b)
      : []
    ).map((n) => {
      const read = (name: string) => readFileSync(file(n, name), 'utf8').replace(/\n$/, '')
      return { n, window: read('window'), rc: read('rc'), pid: Number(read('pid')) }
    })
  /** What the pane `n` has shown, or nothing while there is none. */
  const shown = (n: number) => (existsSync(file(n, 'log')) ? readFileSync(file(n, 'log'), 'utf8') : '')
  const seed = (n: number, window: string, rc: string, pid: number, log = '') => {
    mkdirSync(join(state, String(n)), { recursive: true })
    for (const [name, text] of Object.entries({ window, rc, pid: String(pid), log })) writeFileSync(file(n, name), `${text}${name === 'log' ? '' : '\n'}`)
  }
  const childOf = (pid: number) => spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).stdout.trim()
  /** The pane `n` now has a shell with a child, whose process ID this gives. */
  const busy = async (n: number) => {
    const shell = spawn('/bin/sh', ['-c', '/bin/sleep 600; exec /bin/sleep 600'], { detached: true, stdio: 'ignore' })
    writeFileSync(pids, `-${shell.pid}\n`, { flag: 'a' })
    await until(() => childOf(shell.pid!) !== '', 'busy')
    writeFileSync(file(n, 'pid'), `${shell.pid}\n`)
    return Number(childOf(shell.pid!))
  }
  /** The pane `n` now has a shell that is still starting: it has a child until the script waits, and none after. */
  const starting = async (n: number) => writeFileSync(join(dir, 'starting'), String(await busy(n)))
  const sleeps = () => (existsSync(join(dir, 'sleeps')) ? readFileSync(join(dir, 'sleeps'), 'utf8').length : 0)
  /** The server in the pane of `path`. */
  const reopened = (path: string) => Number(childOf(panes().find((p) => p.rc === path)!.pid))
  const copies = () => {
    const root = join(user, '.local', 'share', 'claude-backup')
    return existsSync(root) ? readdirSync(root).flatMap((run) => readdirSync(join(root, run)).map((name) => readFileSync(join(root, run, name), 'utf8'))) : []
  }
  return {
    dir,
    user,
    home,
    versions,
    claude,
    env,
    list,
    record,
    project,
    old,
    posing,
    remember,
    run,
    panes,
    reopened,
    copies,
    state,
    shown,
    seed,
    busy,
    starting,
    sleeps,
  }
}

// Each test has a machine of its own and mostly waits for processes.
// Not indented, so that the texts of several lines in it stay as they are.
describe('the script that reopens Remote Control', { concurrency: 2 }, () => {
  test(
    'each listed directory has its own server moved, whatever its record leaves out and also when it is too old to wait for, and no other process is signalled; a second run changes nothing',
    linux,
    async (t) => {
      const m = machine(t)
      // A space, a `#`, letters outside ASCII; `same/name` and the unlisted `same-name` have one record name.
      const [spaced, twin, quiet, bare, broken, same, reused, aged, gone] = [
        'my work/dự án #1',
        'other/app',
        'quiet/app',
        'bare',
        'broken',
        'same/name',
        'reused',
        'aged',
        'gone',
      ].map(m.project) as [string, string, string, string, string, string, string, string, string]
      const [current, elsewhere, another] = [m.project('current'), m.project('same-name'), m.project('another')]
      const pids = [await m.old(spaced), await m.old(twin), await m.old(quiet), await m.old(bare), await m.old(broken), await m.old(aged)]
      const bystanders = [
        await m.posing(spaced, ['claude', '--remote-control']),
        await m.posing(spaced, ['other-tool', 'remote-control']),
        await m.posing(spaced, ['claude', 'mcp', 'serve', 'remote-control']),
        await m.old(current, { version: '2.0.0' }),
        await m.old(elsewhere),
        await m.old(another),
      ]
      // Just inside the 3.5 hours. Then records that leave out one list, and both.
      m.remember(spaced, pids[0]!, { hours: 3.4 })
      m.remember(twin, pids[1]!, { open: [] })
      m.remember(bare, pids[3]!, { open: [], parked: [] })
      m.remember(broken, pids[4]!)
      writeFileSync(m.record(broken), '[]')
      // `quiet` has no record. An old one names its process ID, which was another process then.
      m.remember(join(m.dir, 'nowhere'), pids[2]!, { procStart: '1' })
      // The record that `same/name` has is that of the unlisted directory, and the one of `reused` has an ID now another's.
      m.remember(same, bystanders[4]!, { dir: elsewhere })
      m.remember(reused, bystanders[5]!, { procStart: '1' })
      // Older than the 3.5 hours: one that names no open thread, and one of no server, whose threads do not come back.
      m.remember(aged, pids[5]!, { open: [], hours: 5 })
      m.remember(gone, 0, { hours: 5 })
      writeFileSync(join(gone, '.drop'), '')
      writeFileSync(join(spaced, '.park'), '')
      const moved = [same, reused, spaced, twin, quiet, bare, broken, aged, gone]
      m.list(...moved, current)

      const first = await m.run()
      assert.deepEqual(
        bystanders.map(alive),
        bystanders.map(() => true),
        first.output,
      )
      assert.match(first.output, /DONE/)
      const counted = (missing: number) => `done, 1 open threads are back; suspended threads missing: ${missing}`
      for (const [path, said] of [
        [same, 'done'],
        [reused, counted(0)],
        [spaced, counted(1)],
        [twin, 'done'],
        [quiet, 'done'],
        [bare, 'done'],
        [broken, 'done'],
        [aged, 'done'],
        [gone, 'done'],
      ])
        assert.ok(first.output.includes(`${path}: ${said}\n`), first.output)
      assert.ok(first.output.includes(`${broken}: ${m.record(broken)} cannot be read: suspended threads could not be checked\n`), first.output)
      assert.ok(first.output.includes(`${quiet}: no record of this directory at ${m.record(quiet)}: suspended threads could not be checked\n`), first.output)
      assert.ok(first.output.includes(`${aged}: the record is older than 3.5 hours: suspended threads could not be checked\n`), first.output)
      assert.ok(first.output.includes(`${gone}: no server runs and its record is older than 3.5 hours`), first.output)
      assert.ok(!first.output.includes(`${same}: no record`), first.output)
      assert.ok(first.output.includes(`${current}: runs the installed version, left alone\n`), first.output)
      assert.deepEqual(
        pids.map(alive),
        pids.map(() => false),
        'the old servers',
      )
      assert.equal(readFileSync(join(spaced, '.signalled'), 'utf8'), 'copied\n')
      assert.equal(m.copies().length, 8, 'copies of records')
      assert.deepEqual(
        m.panes().map((p) => p.rc),
        moved,
      )
      const servers = moved.map(m.reopened)
      for (const [i, path] of moved.entries()) {
        assert.equal(readlinkSync(`/proc/${servers[i]}/exe`), join(m.versions, '2.0.0'))
        assert.equal(readlinkSync(`/proc/${servers[i]}/cwd`), path)
      }

      const second = await m.run()
      assert.match(second.output, /DONE/)
      assert.equal(second.output.match(/left alone/g)?.length, 10, second.output)
      assert.equal(m.panes().length, 9, 'one pane for each directory')
      assert.deepEqual([...servers, ...bystanders].map(alive), Array(15).fill(true), 'the servers and bystanders after a second run')

      // Its server gone, as after a run that stopped there: the pane of the project is taken again.
      process.kill(servers[2]!, 'SIGKILL')
      await until(() => !alive(servers[2]!), 'gone')
      await m.starting(m.panes().find((pane) => pane.rc === spaced)!.n)
      assert.match((await m.run()).output, /DONE/)
      assert.equal(m.panes().length, 9, 'one pane for each directory')
      assert.equal(alive(m.reopened(spaced)), true)
    },
  )

  test(
    'typed by hand it runs in one pane of its own, with the SYSTEM_HOME it was given, and leaves a pane in which something else runs unless it is typed there; `run` without that session and a second run beside it are refused',
    linux,
    async (t) => {
      const m = machine(t)
      const path = m.project('app')
      const pid = await m.old(path)
      m.list(path)
      const output = () => m.shown(0)
      // No tmux session yet: the script makes it.
      rmSync(m.state, { recursive: true })
      assert.match((await m.run(['run'])).output, /ERROR: .*run the script without an argument/)
      assert.equal(alive(pid), true)

      assert.equal((await m.run([])).status, 0)
      await until(() => /DONE/.test(output()), 'done')
      assert.ok(output().includes(`${path}: done\n`), output())
      assert.equal(alive(pid), false)

      await m.starting(0)
      assert.equal((await m.run([])).status, 0)
      await until(() => /left alone[^]*DONE/.test(output()), 'done again')
      assert.deepEqual(
        m.panes().map((p) => p.window),
        ['move', 'rc'],
      )

      // Both panes now have a shell with a child, as where the person started something of their own; the server is gone.
      process.kill(m.reopened(path), 'SIGKILL')
      const busy = [await m.busy(0), await m.busy(1)]
      busy.push(...m.panes().map((p) => p.pid))
      assert.equal((await m.run([])).status, 0)
      await until(() => /DONE/.test(m.shown(2)), 'done in a new pane')
      assert.deepEqual(
        busy.map(alive),
        busy.map(() => true),
        'the shells of the panes and what runs in them',
      )
      assert.deepEqual(
        m.panes().map((p) => p.window),
        ['move', 'rc', 'move', 'rc'],
      )
      const before = output().length
      await m.run([], { TMUX_PANE: '%0' })
      await until(() => /DONE/.test(output().slice(before)), 'done in the pane it was typed in')
      assert.equal(m.panes().length, 4, 'typed in a pane of its own')

      const lock = join(m.user, '.local', 'share', 'claude-rc.lock')
      const holder = spawn('flock', [lock, '/bin/sleep', '60'], { detached: true, stdio: 'ignore' })
      writeFileSync(m.env.PIDS, `-${holder.pid}\n`, { flag: 'a' })
      await until(() => spawnSync('flock', ['-n', lock, 'true']).status !== 0, 'locked')
      for (const args of [[], ['run']]) assert.match((await m.run(args)).output, /ERROR: another run has not ended/)
    },
  )

  test('the run stops before the next project unless the new server is ready, has the open threads and still lives', linux, async (t) => {
    const m = machine(t)
    const next = m.project('next')
    const b = await m.old(next)
    m.remember(next, b)
    const lost = 'opened again, but the record does not show every thread that was open'
    // Fewer rounds than the sixty of a real run: a new server is up after the second.
    const unready = 'not ready after 3 seconds'
    for (const [marker, message] of [
      ['.down', unready],
      ['.deaf', unready],
      ['.ends', 'the new server ended'],
      ['.drop', lost],
      ['.silent', lost],
    ] as const) {
      const first = m.project(marker.slice(1))
      writeFileSync(join(first, marker), '')
      if (marker === '.deaf') {
        // Its pane of an earlier run, where the server of then said it was connected.
        m.seed(99, 'rc', first, 4194305, 'Connected · earlier\n')
      } else if (marker !== '.down') m.remember(first, 0)
      m.list(first, next)
      const { output } = await m.run(['run'], { REOPEN_ROUNDS: '3' })
      assert.ok(output.includes(`ERROR: ${first}: ${message}`), output)
      assert.doesNotMatch(output, /DONE/, marker)
      assert.equal(alive(b), true, marker)
    }
  })

  test('a server is not stopped, and none is started beside it, when a guard says so', linux, async (t) => {
    const m = machine(t)
    const backup = join(m.user, '.local', 'share', 'claude-backup')
    type Arrange = (path: string) => Promise<{ pids: number[]; message: string }>
    const one =
      (message: string, then: (path: string, pid: number) => void, args: string[] = []): Arrange =>
      async (path) => {
        const pid = await m.old(path, { args })
        then(path, pid)
        return { pids: [pid], message }
      }
    const mark =
      (marker: string, message: string): Arrange =>
      async (path) => {
        writeFileSync(join(path, marker), '')
        return { pids: [await m.old(path)], message }
      }
    const form = 'does not have the form'
    /** A server started in `path` keeps serving its record after the directory was renamed and made again. */
    const movedAway = async (path: string) => {
      const pid = await m.old(path)
      m.remember(path, pid)
      renameSync(path, `${path}-now`)
      m.project(basename(path))
      return { pids: [pid], message: `process ${pid}, which still runs and works in ${path}-now` }
    }
    const guards: Record<string, Arrange> = {
      movedAway,
      // As above, and another server was then started in the new directory.
      movedAwayBeside: async (path) => {
        const { pids, message } = await movedAway(path)
        return { pids: [...pids, await m.old(path)], message }
      },
      // The record names a live process in the directory that no search finds by its command line.
      misnamed: async (path) => {
        const pid = await m.posing(path, ['claude', '--debug', 'remote-control'])
        m.remember(path, pid)
        return { pids: [pid], message: `process ${pid}, which still runs and works in ${path}` }
      },
      another: async (path) => {
        writeFileSync(join(path, '.sessions'), '')
        return one('running sessions and no record of this directory', (path, pid) => m.remember(path, pid, { dir: join(m.dir, 'elsewhere'), procStart: '1' }))(
          path,
        )
      },
      old: one('older than 3.5 hours', (path, pid) => m.remember(path, pid, { hours: 3.6 })),
      unrecorded: mark('.sessions', 'running sessions and no record'),
      unreadable: async (path) => {
        writeFileSync(join(path, '.sessions'), '')
        return one('running sessions and its record', (path, pid) => {
          m.remember(path, pid)
          writeFileSync(m.record(path), 'not JSON')
        })(path)
      },
      otherwise: one(form, (path, pid) => m.remember(path, pid, { open: ['another way'] })),
      // Each is a record of the real form but for one field, left out or of another kind.
      ...Object.fromEntries(
        Object.entries({ pid: undefined, procStart: undefined, dir: undefined, projectThreadSessionIds: { session_01OpenThreadAAAAAAAA: 1 } }).map(
          ([key, value]) => [
            key,
            one(form, (path, pid) => {
              m.remember(path, pid)
              writeFileSync(m.record(path), JSON.stringify({ ...JSON.parse(readFileSync(m.record(path), 'utf8')), [key]: value }))
            }),
          ],
        ),
      ),
      second: async (path) => ({ pids: [await m.old(path), await m.old(path, { version: '2.0.0' })], message: 'more than one server' }),
      archives: one('--no-create-session-in-dir', () => {}, ['--no-create-session-in-dir']),
      // Its directory was renamed after the server started; an old record of the new name has its ID from another time.
      renamed: async (path) => {
        const was = m.project('was')
        const pid = await m.old(was)
        m.remember(was, pid)
        rmSync(path, { recursive: true })
        renameSync(was, path)
        m.remember(path, pid, { procStart: '1' })
        return { pids: [pid], message: `the record ${m.record(was)} names` }
      },
      // Without a number of rounds of its own, the script waits sixty.
      stays: mark('.stays', 'did not end within 60 seconds'),
      returns: async (path) => ({ ...(await mark('.returns', 'another server is there')(path)), pids: [] }),
      uncopied: one('the record could not be copied', (path, pid) => {
        m.remember(path, pid)
        rmSync(backup, { recursive: true, force: true })
        writeFileSync(backup, '')
      }),
    }
    for (const [name, arrange] of Object.entries(guards)) {
      const path = m.project(name)
      const { pids, message } = await arrange(path)
      m.list(path)
      const waited = m.sleeps()
      const { output } = await m.run()
      if (name === 'stays') assert.equal(m.sleeps() - waited, 60)
      assert.ok(
        output.split('\n').some((line) => line.startsWith(`ERROR: ${path}: `) && line.includes(message)),
        `${name}: ${output}`,
      )
      assert.deepEqual(
        pids.map(alive),
        pids.map(() => true),
        name,
      )
      assert.deepEqual(m.panes(), [], name)
    }
  })

  test(
    'a plain file or a link to nothing as `claude`, and a file of directories that says nothing usable, stop it before anything changes',
    linux,
    async (t) => {
      const m = machine(t)
      const path = m.project('app')
      const pid = await m.old(path)
      m.remember(path, pid)
      const refused = async (message: RegExp) => {
        for (const args of [[], ['run']]) assert.match((await m.run(args)).output, message)
        assert.equal(alive(pid), true)
        assert.deepEqual(m.panes(), [])
        assert.deepEqual(m.copies(), [])
        assert.equal(existsSync(join(m.user, '.local', 'share', 'claude-rc.lock')), false)
      }
      const how = /ERROR: .*remote-control\.txt.*one absolute path on a line, the one to move last at the end/
      await refused(how)
      m.list()
      await refused(how)
      writeFileSync(join(m.home, 'remote-control.txt'), '\n\n')
      await refused(how)
      m.list(path, 'app')
      await refused(/ERROR: not an absolute path of a directory: app/)
      m.list(path, join(m.dir, 'nowhere'))
      await refused(/ERROR: not an absolute path of a directory: .*nowhere/)

      m.list(path)
      const restore = new RegExp(`ln -sfn ${m.versions}/<version> ${m.claude}\\nInstalled versions: 1\\.0\\.0 2\\.0\\.0\\n`)
      rmSync(m.claude)
      writeFileSync(m.claude, '#!/bin/sh\n', { mode: 0o755 })
      await refused(restore)
      assert.equal(readFileSync(m.claude, 'utf8'), '#!/bin/sh\n')
      rmSync(m.claude)
      symlinkSync(join(m.versions, '0.9.0'), m.claude)
      await refused(restore)
      assert.equal(readlinkSync(m.claude), join(m.versions, '0.9.0'))
    },
  )

  test('on a system other than Linux it refuses with one line', { timeout: 300_000 }, () => {
    const { status, stdout, stderr } = spawnSync('/bin/bash', [script], {
      encoding: 'utf8',
      env: { OSTYPE: 'darwin24', HOME: '/nowhere', PATH: '/usr/bin:/bin' },
      timeout: 20_000,
    })
    assert.equal(status, 1)
    assert.equal(stdout + stderr, 'ERROR: this script reads /proc and runs on Linux alone.\n')
  })
})
