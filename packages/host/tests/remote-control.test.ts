/**
 * `scripts/reopen-remote-control.sh` on a scratch HOME and SYSTEM_HOME. Each version of `claude` is a copy of bash, so
 * `claude remote-control` runs the stand-in server, the file `remote-control` of its directory. `tmux` is a stand-in
 * whose panes are processes of this test. The script's search also reads the other processes of the machine.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

const script = resolve(import.meta.dirname, '..', '..', '..', 'scripts', 'reopen-remote-control.sh')
const linux = { timeout: 300_000, skip: process.platform !== 'linux' && 'the script reads /proc: Linux only' }

/** An old server starts no session of its own unless asked; a new one takes over the record of its directory. */
const server = `
trap 'if [ -e .returns ] && [ -n "$OLD" ]; then ( exec -a claude "$BASH" remote-control ) >/dev/null 2>&1 & echo $! >> "$PIDS"; fi; grep -qF "\\"$PWD\\"" "$HOME"/.local/share/claude-backup/*/*.json 2>/dev/null && echo copied > .signalled || echo uncopied > .signalled; exit 0' INT
if [ -z "$OLD" ]; then
  [ -e .down ] && exit 1
  rec=$(cat .record)
  [ -f "$rec" ] && sed -i "s/\\"pid\\":[0-9]*/\\"pid\\":$$/" "$rec"
  # The same threads under another prefix; with .park, the open ones suspended and the suspended ones gone.
  [ -f "$rec" ] && sed -i 's/session_/cse_/g' "$rec"
  [ -e .park ] && sed -i 's/"projectThreadSessionIds":\\(\\[[^]]*\\]\\),"parkedProjectThreadSessionIds":\\[[^]]*\\]/"projectThreadSessionIds":[],"parkedProjectThreadSessionIds":\\1/' "$rec"
  [ -e .drop ] && sed -i 's/"projectThreadSessionIds":\\[[^]]*\\]/"projectThreadSessionIds":[]/' "$rec"
  [ -e .silent ] && sed -i "s/\\"pid\\":[0-9]*/\\"pid\\":0/" "$rec"
  echo 'Connected · stand-in'
fi
[ -e .sessions ] && { /bin/sleep 600 >/dev/null 2>&1 & echo $! >> "$PIDS"; }
[ -n "$OLD" ] && [ -e .stays ] && trap '' INT
mkfifo ".wait.$$"; exec 7<>".wait.$$"
: > ".up.$$"
while :; do read -r -t 600 -u 7; done
`

/** The subcommands the script uses; anything else is refused. A pane's process gets no SYSTEM_HOME, as a tmux server that already ran would give none. */
const tmux = `#!${process.execPath}
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const file = process.env.TMUX_STATE
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { panes: [], next: 0 }
const argv = process.argv.slice(2)
const utf8 = argv[0] === '-u' && !!argv.shift()
// Without -u, in a locale that is not UTF-8, tmux writes \`_\` for what is outside ASCII.
const shown = (text) => (utf8 ? text : text.replace(/[^\\x00-\\x7f]/g, '_'))
const [command, ...rest] = argv
const flags = {}, words = []
for (let i = 0; i < rest.length; i++) {
  if (['-t', '-s', '-n', '-x', '-y', '-c', '-F', '-S'].includes(rest[i]) && !(command === 'list-panes' && rest[i] === '-s')) flags[rest[i]] = rest[++i]
  else if (rest[i].startsWith('-')) flags[rest[i]] = true
  else words.push(rest[i])
}
const fail = () => process.exit(1)
const pane = () => state.panes.find((p) => p.id === flags['-t']) ?? fail()
const save = () => fs.writeFileSync(file, JSON.stringify(state))
const start = (p, run) => {
  const log = fs.openSync(file + '.' + p.id, 'w')
  const env = { ...process.env }
  delete env.SYSTEM_HOME
  const child = spawn('/bin/sh', ['-c', run], { cwd: flags['-c']?.replace(/#(.)/g, (_, c) => (c === '#' ? '#' : '')), env, detached: true, stdio: ['ignore', log, log] })
  p.pid = child.pid
  fs.appendFileSync(process.env.PIDS, '-' + child.pid + '\\n')
  child.unref()
}
const open = (window, run) => {
  const p = { id: '%' + state.next++, window, rc: '' }
  state.panes.push(p)
  start(p, run)
  save()
  if (flags['-P']) console.log(p.id)
}
if (command === 'has-session') state.session || fail()
else if (command === 'new-session') { state.session ? fail() : (state.session = true); open(flags['-n'], words[0]) }
else if (command === 'new-window') state.session ? open(flags['-n'], words[0]) : fail()
else if (command === 'split-window') state.panes.some((p) => p.window === 'rc') ? open('rc', words[0]) : fail()
else if (command === 'respawn-pane') { const p = pane(); flags['-k'] || fail(); try { process.kill(-p.pid, 'SIGKILL') } catch {} start(p, words[0]); save() }
else if (command === 'list-panes') for (const p of state.panes) console.log(shown(p.id + ' ' + p.pid + ' ' + p.rc))
else if (command === 'list-windows') for (const p of state.panes) console.log(p.window)
else if (command === 'set-option' && flags['-p']) { pane().rc = words[1]; save() }
else if (command === 'capture-pane') process.stdout.write(shown(fs.readFileSync(file + '.' + pane().id, 'utf8')))
else if (command === 'display-message') console.log(pane().pid)
else if (!['set-option', 'select-layout', 'select-window', 'resize-window', 'attach', 'switch-client'].includes(command)) fail()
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

async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (done()) return
    await wait(50)
  }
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
  // The script waits a second at a time, up to sixty times.
  writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexec /bin/sleep 0.05\n')
  for (const name of ['tmux', 'sleep']) chmodSync(join(bin, name), 0o755)
  writeFileSync(pids, '')
  // `run` is what the script starts in a pane of its own session.
  writeFileSync(join(dir, 'tmux.json'), JSON.stringify({ session: true, panes: [], next: 0 }))
  const env = { HOME: user, SYSTEM_HOME: home, PATH: `${bin}:/usr/bin:/bin`, TMPDIR: dir, TMUX_STATE: join(dir, 'tmux.json'), PIDS: pids }
  t.after(() => {
    for (const pid of readFileSync(pids, 'utf8').split('\n').filter(Boolean)) {
      try {
        process.kill(Number(pid), 'SIGKILL')
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true })
  })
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
  const remember = (path: string, pid: number, { open = ['session_01OpenThreadAAAAAAAA'], parked = ['cse_01ParkedThreadBBBBBBBB'], hours = 0 } = {}) => {
    mkdirSync(dirname(record(path)), { recursive: true })
    writeFileSync(record(path), JSON.stringify({ pid, dir: path, projectThreadSessionIds: open, parkedProjectThreadSessionIds: parked }))
    const then = new Date(Date.now() - hours * 3_600_000)
    utimesSync(record(path), then, then)
  }
  const run = (args = ['run'], extra: Record<string, string> = {}): Promise<{ status: number | null; output: string }> => {
    const child = spawn('/bin/bash', [script, ...args], { cwd: dir, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000, killSignal: 'SIGKILL' })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    return new Promise((done) => child.on('close', (status) => done({ status, output })))
  }
  const panes = (): { id: string; pid: number; rc: string; window: string }[] => (existsSync(env.TMUX_STATE) ? JSON.parse(readFileSync(env.TMUX_STATE, 'utf8')).panes : [])
  /** The server in the pane of `path`. */
  const reopened = (path: string) => {
    const pane = panes().find((p) => p.rc === path)!
    return Number(spawnSync('pgrep', ['-P', String(pane.pid)], { encoding: 'utf8' }).stdout.trim())
  }
  const copies = () => {
    const root = join(user, '.local', 'share', 'claude-backup')
    return existsSync(root) ? readdirSync(root).flatMap((run) => readdirSync(join(root, run)).map((name) => readFileSync(join(root, run, name), 'utf8'))) : []
  }
  return { dir, user, home, versions, claude, env, list, record, project, old, posing, remember, run, panes, reopened, copies, state: env.TMUX_STATE }
}

test('each listed directory has its old server moved, found by directory or by its record, and no other process is signalled; a second run changes nothing', linux, async (t) => {
  const m = machine(t)
  // A space, a `#`, letters outside ASCII, two directories with one last name, and one whose directory was renamed under its server.
  const spaced = m.project('my work/dự án #1')
  const twin = m.project('other/app')
  const renamed = m.project('renamed/app')
  const current = m.project('current/app')
  const pids = [await m.old(spaced), await m.old(twin), await m.old(renamed)]
  const kept = await m.old(current, { version: '2.0.0' })
  // Just inside the 3.5 hours.
  for (const [i, path] of [spaced, twin, renamed].entries()) m.remember(path, pids[i]!, { hours: 3.4 })
  renameSync(renamed, `${renamed}-moved`)
  m.project('renamed/app')
  const bystanders = [
    await m.posing(spaced, ['claude', '--remote-control']),
    await m.posing(spaced, ['other-tool', 'remote-control']),
    await m.posing(spaced, ['claude', 'mcp', 'serve', 'remote-control']),
    kept,
  ]
  writeFileSync(join(twin, '.park'), '')
  m.list(spaced, twin, renamed, current)

  const first = await m.run()
  assert.match(first.output, /DONE/)
  for (const [path, missing] of [[spaced, 0], [twin, 1], [renamed, 0]] as const) assert.ok(first.output.includes(`${path}: done, 1 open threads are back; suspended threads missing: ${missing}\n`), first.output)
  assert.ok(first.output.includes(`${current}: runs the installed version, left alone\n`), first.output)
  assert.deepEqual(pids.map(alive), [false, false, false])
  assert.deepEqual(bystanders.map(alive), [true, true, true, true])
  assert.equal(readFileSync(join(spaced, '.signalled'), 'utf8'), 'copied\n')
  assert.equal(m.copies().length, 3)
  assert.deepEqual(m.panes().map((p) => p.rc), [spaced, twin, renamed])
  const servers = [spaced, twin, renamed].map(m.reopened)
  for (const [i, path] of [spaced, twin, renamed].entries()) {
    assert.equal(readlinkSync(`/proc/${servers[i]}/exe`), join(m.versions, '2.0.0'))
    assert.equal(readlinkSync(`/proc/${servers[i]}/cwd`), path)
  }

  const second = await m.run()
  assert.match(second.output, /DONE/)
  assert.equal(second.output.match(/left alone/g)?.length, 4, second.output)
  assert.equal(m.panes().length, 3)
  assert.deepEqual([...servers, ...bystanders].map(alive), Array(7).fill(true))

  // Its server gone, as after a run that stopped there: the pane of the project is taken again.
  process.kill(servers[0]!, 'SIGKILL')
  await until(() => !alive(servers[0]!), 'gone')
  assert.match((await m.run()).output, /DONE/)
  assert.equal(m.panes().length, 3)
  assert.equal(alive(m.reopened(spaced)), true)
})

test('typed by hand it runs in one pane of its own, with the SYSTEM_HOME it was given, and is refused while another run goes', linux, async (t) => {
  const m = machine(t)
  const path = m.project('app')
  const pid = await m.old(path)
  m.list(path)
  const output = () => readFileSync(`${m.state}.%0`, 'utf8')
  // No tmux session yet: the script makes it.
  rmSync(m.state)

  assert.equal((await m.run([])).status, 0)
  await until(() => existsSync(`${m.state}.%0`) && /DONE/.test(output()), 'done')
  assert.ok(output().includes(`${path}: done\n`), output())
  assert.equal(alive(pid), false)

  assert.equal((await m.run([])).status, 0)
  await until(() => /left alone[^]*DONE/.test(output()), 'done again')
  assert.deepEqual(m.panes().map((p) => p.window), ['move', 'rc'])

  const lock = join(m.user, '.local', 'share', 'claude-rc.lock')
  const holder = spawn('flock', [lock, '/bin/sleep', '60'], { detached: true, stdio: 'ignore' })
  writeFileSync(m.env.PIDS, `-${holder.pid}\n`, { flag: 'a' })
  await until(() => spawnSync('flock', ['-n', lock, 'true']).status !== 0, 'locked')
  for (const args of [[], ['run']]) assert.match((await m.run(args)).output, /ERROR: another run has not ended/)
})

for (const [why, marker, message] of [
  ['a new server that does not come up', '.down', 'not ready after 60 seconds'],
  ['an open thread missing from the new record', '.drop', 'opened again, but the record does not show every thread that was open'],
  ['a record that the new server does not take over', '.silent', 'opened again, but the record does not show every thread that was open'],
] as const) {
  test(`${why} stops the run before the next project`, linux, async (t) => {
    const m = machine(t)
    const [first, next] = [m.project('first'), m.project('next')]
    const [a, b] = [await m.old(first), await m.old(next)]
    m.remember(first, a)
    m.remember(next, b)
    writeFileSync(join(first, marker), '')
    m.list(first, next)
    const { output } = await m.run()
    assert.ok(output.includes(`ERROR: ${first}: ${message}`), output)
    assert.doesNotMatch(output, /DONE/)
    assert.deepEqual([alive(a), alive(b)], [false, true])
  })
}

type Machine = ReturnType<typeof machine>
const guards: [string, RegExp, (m: Machine, path: string) => Promise<number[]>][] = [
  ['a record with open threads that is older than 3.5 hours', /older than 3\.5 hours/, async (m, path) => {
    const pid = await m.old(path)
    m.remember(path, pid, { hours: 3.6 })
    return [pid]
  }],
  ['running sessions and no record', /running sessions and no record/, async (m, path) => {
    writeFileSync(join(path, '.sessions'), '')
    return [await m.old(path)]
  }],
  ['a record that is not JSON', /cannot be read, or does not have the form/, async (m, path) => {
    const pid = await m.old(path)
    m.remember(path, pid)
    writeFileSync(m.record(path), 'not JSON')
    return [pid]
  }],
  ['a record that names its threads another way', /cannot be read, or does not have the form/, async (m, path) => {
    const pid = await m.old(path)
    m.remember(path, pid, { open: ['another way'] })
    return [pid]
  }],
  ['a record with no directory in it', /cannot be read, or does not have the form/, async (m, path) => {
    const pid = await m.old(path)
    m.remember(path, pid)
    writeFileSync(m.record(path), JSON.stringify({ pid, projectThreadSessionIds: [], parkedProjectThreadSessionIds: [] }))
    return [pid]
  }],
  ['a record that cannot be copied', /the record could not be copied/, async (m, path) => {
    const pid = await m.old(path)
    m.remember(path, pid)
    writeFileSync(join(m.user, '.local', 'share', 'claude-backup'), '')
    return [pid]
  }],
  ['a second server in the directory', /more than one server/, async (m, path) => [await m.old(path), await m.old(path, { version: '2.0.0' })]],
  ['a server started with --no-create-session-in-dir', /--no-create-session-in-dir/, async (m, path) => [await m.old(path, { args: ['--no-create-session-in-dir'] })]],
]
for (const [why, message, arrange] of guards) {
  test(`a server is not stopped with ${why}`, linux, async (t) => {
    const m = machine(t)
    const path = m.project('app')
    const pids = await arrange(m, path)
    m.list(path)
    const { output } = await m.run()
    assert.match(output, new RegExp(`ERROR: ${path}: .*${message.source}`))
    assert.deepEqual(pids.map(alive), pids.map(() => true))
    assert.deepEqual(m.panes(), [])
  })
}

for (const [why, marker, message] of [
  ['an old server that does not end', '.stays', 'did not end within 60 seconds'],
  ['a server that is there again after the old one ended', '.returns', 'another server is there'],
] as const) {
  test(`${why} stops the run, and no server is started beside it`, linux, async (t) => {
    const m = machine(t)
    const path = m.project('app')
    writeFileSync(join(path, marker), '')
    await m.old(path)
    m.list(path)
    const { output } = await m.run()
    assert.match(output, new RegExp(`ERROR: ${path}: .*${message}`))
    assert.deepEqual(m.panes(), [])
  })
}

test('a pane of an earlier run in which something else runs is left as it is, unless the command is typed in it', linux, async (t) => {
  const m = machine(t)
  const path = m.project('app')
  // Shells with a child, as panes where the person started something of their own.
  const busy = async () => {
    const shell = spawn('/bin/sh', ['-c', '/bin/sleep 600; :'], { detached: true, stdio: 'ignore' })
    writeFileSync(m.env.PIDS, `-${shell.pid}\n`, { flag: 'a' })
    await until(() => spawnSync('pgrep', ['-P', String(shell.pid)]).status === 0, 'busy')
    return shell.pid!
  }
  const [server, move] = [await busy(), await busy()]
  writeFileSync(m.state, JSON.stringify({ session: true, next: 2, panes: [{ id: '%0', window: 'rc', rc: path, pid: server }, { id: '%1', window: 'move', rc: 'move', pid: move }] }))
  m.list(path)
  await m.run([])
  await until(() => existsSync(`${m.state}.%2`) && /DONE/.test(readFileSync(`${m.state}.%2`, 'utf8')), 'done')
  assert.deepEqual([server, move].map(alive), [true, true])
  assert.equal(m.panes().length, 4)

  await m.run([], { TMUX_PANE: '%1' })
  await until(() => existsSync(`${m.state}.%1`) && /DONE/.test(readFileSync(`${m.state}.%1`, 'utf8')), 'done in the pane it was typed in')
  assert.equal(m.panes().length, 4)
})

test('an old record that names no open thread does not hold the run, and with no server a record that old is not waited for', linux, async (t) => {
  const m = machine(t)
  const [quiet, gone] = [m.project('quiet'), m.project('gone')]
  const pid = await m.old(quiet)
  m.remember(quiet, pid, { open: [], hours: 5 })
  m.remember(gone, 0, { hours: 5 })
  writeFileSync(join(gone, '.drop'), '')
  m.list(quiet, gone)
  const { output } = await m.run()
  assert.match(output, /DONE/)
  assert.ok(output.includes(`${gone}: no server runs and its record is older than 3.5 hours`), output)
  assert.equal(alive(pid), false)
})

test('with no server, as after a run that stopped halfway, the open threads of a recent record are still waited for', linux, async (t) => {
  const m = machine(t)
  const path = m.project('app')
  m.remember(path, 0)
  writeFileSync(join(path, '.drop'), '')
  m.list(path)
  assert.match((await m.run()).output, /ERROR: .*does not show every thread that was open/)
})

test('a plain file or a link to nothing as `claude`, and a file of directories that says nothing usable, stop it before anything changes', linux, async (t) => {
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
})

test('on a system other than Linux it refuses with one line', { timeout: 30_000 }, () => {
  const { status, stdout, stderr } = spawnSync('/bin/bash', [script], { encoding: 'utf8', env: { OSTYPE: 'darwin24', HOME: '/nowhere', PATH: '/usr/bin:/bin' }, timeout: 20_000 })
  assert.equal(status, 1)
  assert.equal(stdout + stderr, 'ERROR: this script reads /proc and runs on Linux alone.\n')
})
