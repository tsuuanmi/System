/**
 * `host update` run for real on a scratch home against a scratch origin whose commits are fake releases
 * (`tests/fixtures/release`). `corepack`, `systemctl` and `launchctl` are stand-ins first on PATH; the Hosts the tests start are the
 * fake release's `serve`, which answers `host.status` through the real socket module.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, test, type TestContext } from 'node:test'
import { call, socketPath } from '@system/api/socket'
import { acquireLock } from '../src/lock.ts'
import { inRelease, launcherText, notUp, ready, unitLauncher, type UpdateInput } from '../src/release.ts'
import { serviceFor, type Known } from '../src/service.ts'
import { unitText } from '../src/unit.ts'
import { commit, git } from './fixtures/origin.ts'

const fixtures = resolve(import.meta.dirname, 'fixtures')
const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
/** A scratch home (its name has a space and a quote) with `source/` cloned from a scratch origin holding one release. */
function site(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-update-')))
  const home = join(dir, "h o'me")
  const origin = join(dir, 'origin')
  // An update removes old trials from the temporary directory, so each test has its own.
  const tmp = join(dir, 'tmp')
  mkdirSync(home, { mode: 0o700 })
  for (const path of [origin, tmp]) mkdirSync(path)
  git(origin, 'init', '--quiet', '--initial-branch=main')
  const first = commit(origin)
  git(dir, 'clone', '--quiet', origin, join(home, 'source'))
  const env: Record<string, string | undefined> = { ...process.env, SYSTEM_HOME: home, TMPDIR: tmp, PATH: `${join(fixtures, 'bin')}:${process.env.PATH}`, FAKE_SOCKET_MODULE: resolve(import.meta.dirname, '..', '..', 'api', 'src', 'socket.ts') }
  t.after(async () => {
    try {
      const named = pid(home)
      // An empty file reads as 0, which would signal the whole process group of this run.
      if (named > 0) process.kill(named, 'SIGKILL')
    } catch {}
    // A test that failed partway can leave more than the Host `host.pid` names. The directory goes after all of them.
    await until('the processes of the home to end', () => killOfHome(home) === 0)
    rmSync(dir, { recursive: true, force: true })
  })
  return { home, origin, first, env, tmp }
}

/** Kills every process started with this Host home, whoever its parent is by now, and returns how many there were. Linux alone tells them. */
function killOfHome(home: string): number {
  if (process.platform !== 'linux') return 0
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).filter((name) => {
    try {
      // A process that has ended, also one not yet waited for, shows no environment.
      if (!readFileSync(`/proc/${name}/environ`, 'utf8').split('\0').includes(`SYSTEM_HOME=${home}`)) return false
      process.kill(Number(name), 'SIGKILL')
      return true
    } catch {
      return false
    }
  }).length
}

type Site = ReturnType<typeof site>
interface Run { status: number | null; stdout: string; stderr: string }

/** `host update` as a child process; the promise settles when it exits, and a run that never ends is killed and fails. */
function update(s: Site, ...args: string[]): { done: Promise<Run>; stderr(): string; child: ChildProcess } {
  const child = spawn(process.execPath, [launcher, 'update', ...args], { env: s.env, timeout: 240_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const done = new Promise<Run>((finished) => child.on('close', (status) => finished({ status, stdout, stderr })))
  return { done, stderr: () => stderr, child }
}

const ask = (home: string) => call(socketPath(home), 'host.status', {}, { timeoutMs: 30_000 })

async function until(what: string, ok: () => boolean | Promise<boolean>, limitMs = 120_000): Promise<void> {
  for (let waited = 0; waited < limitMs; waited += 100) {
    if (await Promise.resolve().then(ok).catch(() => false)) return
    await new Promise((done) => setTimeout(done, 100))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** The tests that keep their Host with the stand-in `systemctl`: on macOS `host update` asks launchd instead. */
const systemd = process.platform === 'darwin' && 'Linux: on macOS the Host is kept by launchd, not systemd'

const current = (home: string) => readlinkSync(join(home, 'current'))
const pid = (home: string) => Number(readFileSync(join(home, 'host.pid'), 'utf8'))

// Each test has a home, a repository and a Host of its own and mostly waits for them.
// Not indented, so that the texts of several lines in it stay as they are.
describe('system update', { concurrency: 4 }, () => {
test('a first update installs a release and writes a launcher that runs it; one that cannot write it says which release current names', async (t) => {
  const s = site(t)
  chmodSync(s.home, 0o775)
  const run = await update(s).done
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { release: s.first, previous: null, restarted: false })
  assert.equal(statSync(s.home).mode & 0o777, 0o700, 'a home that was open to others is closed')
  assert.equal(run.stderr.split('open to other users').length, 2, run.stderr)

  const release = join(s.home, 'releases', s.first)
  assert.equal(current(s.home), `releases/${s.first}`, 'current is a relative symlink')
  const installs = readFileSync(join(s.home, 'corepack.log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(installs, [{ cwd: release, args: ['pnpm', 'install', '--frozen-lockfile', '--prod'] }])
  assert.ok(statSync(join(s.home, 'bin', 'system')).mode & 0o100, 'the launcher is executable')
  assert.match(readFileSync(join(s.home, 'bin', 'system'), 'utf8'), new RegExp(`# Fixture release ${readFileSync(join(release, 'version'), 'utf8')}\n`), 'the launcher text comes from the installed release')

  const system = (...args: string[]) => {
    const command = spawnSync(join(s.home, 'bin', 'system'), args, { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 60_000 })
    assert.equal(command.status, 0, command.stderr)
    return JSON.parse(command.stdout)
  }
  assert.deepEqual(system('release-cli', 'help'), { bin: 'cli', args: ['help'], root: `${release}/packages/cli/bin/../../..`, home: s.home })

  const fallbacks: { target: string; run: Run; named: string; text: string }[] = []
  for (const marker of ['missing-launcher-module', 'missing-launcher-export', 'throwing-launcher', 'empty-launcher']) {
    const target = commit(s.origin, marker)
    fallbacks.push({ target, run: await update(s).done, named: current(s.home), text: readFileSync(join(s.home, 'bin', 'system'), 'utf8') })
  }
  assert.deepEqual(fallbacks.map(({ run }) => run.status), [0, 0, 0, 0], fallbacks.map(({ run }) => run.stderr).join('\n'))
  for (const { target, run: fallback, named, text } of fallbacks) {
    assert.equal(JSON.parse(fallback.stdout).release, target)
    assert.equal(named, `releases/${target}`)
    assert.equal(text, launcherText(s.home, process.execPath))
    assert.match(fallback.stderr, /host update: .*launcher.*using the updater's own text/)
  }
  const fallbackRelease = realpathSync(join(s.home, 'current'))
  const expected = (bin: string, args: string[]) => ({ bin, args, root: `${fallbackRelease}/packages/${bin}/bin/../../..`, home: s.home })
  assert.deepEqual(system('host', 'status'), expected('cli', ['host', 'status']))
  assert.deepEqual(system('mcp', 'x'), expected('mcp', ['x']))
  assert.deepEqual(system('unit'), { bin: 'host', args: ['unit'], root: fallbackRelease, home: s.home })
  assert.deepEqual(system('backup', '--keep', '3'), { bin: 'host', args: ['backup', '--keep', '3'], root: fallbackRelease, home: s.home })

  const bin = join(s.home, 'bin')
  rmSync(bin, { recursive: true })
  writeFileSync(bin, '')
  const target = commit(s.origin)
  const unwritten = await update(s).done
  assert.equal(unwritten.status, 1)
  assert.equal(current(s.home), `releases/${target}`)
  assert.ok(unwritten.stderr.includes(`current names ${target}, but the launcher bin/system could not be written: `), unwritten.stderr)
  assert.ok(existsSync(fallbackRelease), 'the release before it is kept')
})

test('an update waits for the running Works, then restarts the Host on the new release, also one that went away and came back meanwhile, and fails when it stays away; older releases are pruned, --to goes back, waits alike and is followed by an update forward, and an update that knows no release before, or finds no Host, removes none', { timeout: 300_000, skip: systemd }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const spawnHost = () => spawn(process.execPath, [join(s.home, 'current', 'packages', 'host', 'bin', 'host.ts'), 'serve'], { env: s.env, detached: true, stdio: 'ignore' })
  const started = spawnHost()
  started.unref()
  writeFileSync(join(s.home, 'host.pid'), String(started.pid))
  writeFileSync(join(s.home, 'running'), '1')
  const root = (commitId: string) => join(s.home, 'releases', commitId)
  await until('the first Host', async () => (await ask(s.home)).root === root(s.first))
  const firstPid = pid(s.home)

  const second = commit(s.origin)
  const waiting = update(s)
  await until('the update to wait', () => waiting.stderr().includes('waiting for 1 running Work'))
  assert.equal(current(s.home), `releases/${s.first}`, 'current is not switched while waiting')
  const rival = await update(s).done
  assert.equal(rival.status, 3, rival.stderr)
  assert.match(rival.stderr, /already running/)

  // A Host that falls silent during the wait fails the update before it switches.
  writeFileSync(join(s.home, 'silent'), '99')
  const silenced = await waiting.done
  assert.equal(silenced.status, 1, silenced.stderr)
  assert.match(silenced.stderr, /listens and does not answer/)
  assert.equal(current(s.home), `releases/${s.first}`)
  rmSync(join(s.home, 'silent'))

  // Which process the unit runs is asked again after the wait: by then it is another one, so nothing is restarted.
  // With the environment of the site, so that the clean-up of the site ends it.
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: s.env, stdio: 'ignore' })
  const replaced = update(s)
  await until('the update to wait', () => replaced.stderr().includes('waiting for 1 running Work'))
  writeFileSync(join(s.home, 'host.pid'), String(other.pid))
  writeFileSync(join(s.home, 'running'), '0')
  const beside = await replaced.done
  assert.deepEqual(JSON.parse(beside.stdout), { release: second, previous: s.first, restarted: false }, beside.stderr)
  assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
  // Back to the first release and the Host of the unit, with a Work that runs.
  writeFileSync(join(s.home, 'host.pid'), String(firstPid))
  writeFileSync(join(s.home, 'running'), '1')
  rmSync(join(s.home, 'current'))
  symlinkSync(join('releases', s.first), join(s.home, 'current'))

  // A Host that goes away during the wait and stays away ends the update before it switches. A second of the wait passes in 5 ms.
  const hurry = 'const real = setTimeout; globalThis.setTimeout = (act, ms, ...rest) => real(act, ms === 1000 ? 5 : ms, ...rest)'
  const left = update({ ...s, env: { ...s.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(hurry)}` } })
  await until('the update to wait', () => left.stderr().includes('waiting for 1 running Work'))
  process.kill(firstPid, 'SIGKILL')
  const away = await left.done
  assert.equal(away.status, 1, away.stderr)
  assert.match(away.stderr, /stopped answering[^\n]*\n.*no Host has answered.*nothing was changed/)
  assert.equal(current(s.home), `releases/${s.first}`)

  // One that the unit starts again meanwhile is waited for, and restarted on the new release as if it had never gone.
  const again = await startHost(s, true)
  const afterwards = update(s)
  await until('the update to wait', () => afterwards.stderr().includes('waiting for 1 running Work'))
  process.kill(again, 'SIGKILL')
  await Promise.race([afterwards.done, until('the update to miss the Host', () => afterwards.stderr().includes('stopped answering'))])
  const returned = await startHost(s, true)

  // One status the Host leaves unanswered does not end the wait.
  writeFileSync(join(s.home, 'silent'), '1')
  writeFileSync(join(s.home, 'running'), '0')
  const done = await afterwards.done
  assert.equal(done.status, 0, done.stderr)
  assert.deepEqual(JSON.parse(done.stdout), { release: second, previous: s.first, restarted: true })
  assert.equal((await ask(s.home)).root, root(second), 'the Host answers from the new release')
  assert.notEqual(pid(s.home), returned)
  const secondLauncher = readFileSync(join(s.home, 'bin', 'system'), 'utf8')

  const third = commit(s.origin)
  // `current` is there after each step that could take it away.
  const looks = join(s.home, 'looks.log')
  const watch = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { appendFileSync, lstatSync } = fs
for (const call of ['rmSync', 'unlinkSync', 'symlinkSync', 'renameSync']) {
  const real = fs[call]
  fs[call] = (...args) => {
    const made = real(...args)
    let there = 'there'
    try { lstatSync(${JSON.stringify(join(s.home, 'current'))}) } catch { there = 'missing' }
    appendFileSync(${JSON.stringify(looks)}, call + ' ' + args.at(call === 'rmSync' || call === 'unlinkSync' ? 0 : 1) + ': current is ' + there + '\\n')
    return made
  }
}
syncBuiltinESMExports()`
  assert.equal((await update({ ...s, env: { ...s.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(watch)}` } }).done).status, 0)
  const looked = readFileSync(looks, 'utf8')
  assert.ok(looked.includes(`renameSync ${join(s.home, 'current')}: current is there`), looked)
  assert.doesNotMatch(looked, /current is missing/)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third].sort(), 'the first release is gone, the second is kept')
  const back = await update(s, '--to', second).done
  assert.deepEqual(JSON.parse(back.stdout), { release: second, previous: third, restarted: true }, back.stderr)
  assert.equal((await ask(s.home)).root, root(second))
  const backLauncher = readFileSync(join(s.home, 'bin', 'system'), 'utf8')
  assert.match(backLauncher, new RegExp(`# Fixture release ${readFileSync(join(root(second), 'version'), 'utf8')}\n`), 'going back writes that release\'s launcher')
  assert.equal(backLauncher, secondLauncher)

  // Forward again after going back, to the newer release, which serves.
  const backPid = pid(s.home)
  const forward = await update(s).done
  assert.deepEqual(JSON.parse(forward.stdout), { release: third, previous: second, restarted: true }, forward.stderr)
  assert.equal((await ask(s.home)).root, root(third), 'the Host answers from the release after the one it went back to')
  const forwardPid = pid(s.home)
  assert.notEqual(forwardPid, backPid)

  // Going back waits for a running Work too.
  writeFileSync(join(s.home, 'running'), '1')
  const waitingBack = update(s, '--to', second)
  await Promise.race([waitingBack.done, until('--to to wait', () => waitingBack.stderr().includes('waiting for 1 running Work'))])
  assert.equal(waitingBack.child.exitCode, null, `--to did not wait: ${waitingBack.stderr()}`)
  assert.equal(current(s.home), `releases/${third}`, 'current is not switched while --to waits')
  assert.deepEqual([(await ask(s.home)).root, pid(s.home)], [root(third), forwardPid], 'the Host is not restarted while --to waits')
  writeFileSync(join(s.home, 'running'), '0')
  const waited = await waitingBack.done
  assert.deepEqual(JSON.parse(waited.stdout), { release: second, previous: third, restarted: true }, waited.stderr)
  assert.equal((await ask(s.home)).root, root(second))

  // `previous` is never the target: current is pointed at the other release, and the Host runs the target.
  rmSync(join(s.home, 'current'))
  symlinkSync(join('releases', third), join(s.home, 'current'))
  const same = await update(s, '--to', second).done
  assert.deepEqual(JSON.parse(same.stdout), { release: second, previous: third, restarted: false }, same.stderr)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third].sort(), 'the other release is kept')

  // The Host runs the target and `current` names it: which release was before is not known.
  const repeated = await update(s, '--to', second).done
  assert.deepEqual(JSON.parse(repeated.stdout), { release: second, previous: null, restarted: false }, repeated.stderr)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third].sort(), 'the same update again keeps the way back')
  assert.doesNotMatch(repeated.stderr, /no Host answers/)

  // Killed after its restart onto a release that never listens, then run again.
  const servingPid = pid(s.home)
  const hangs = commit(s.origin, 'hang-serve')
  const killed = update(s)
  await until('the restart', () => pid(s.home) !== servingPid)
  killed.child.kill('SIGKILL')
  await killed.done
  const resumed = await update(s).done
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.deepEqual(JSON.parse(resumed.stdout), { release: hangs, previous: null, restarted: false })
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third, hangs].sort(), 'the release the Host ran before the kill is kept')
  assert.match(resumed.stderr, /no Host answers/)

  // `main` moved on, to a release that does not come up either: `current` named one that no Host served from.
  const next = commit(s.origin, 'hang-serve')
  const moved = await update(s).done
  assert.deepEqual(JSON.parse(moved.stdout), { release: next, previous: hangs, restarted: false }, moved.stderr)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third, hangs, next].sort(), 'the release that served is kept when no Host answers')
})

test('an update that cannot ask systemd which process the unit runs fails before it switches', { timeout: 300_000, skip: systemd }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const hostPid = await startHost(s, true)
  // A Host that listens and stays silent fails the update before the switch.
  writeFileSync(join(s.home, 'silent'), '99')
  const silentTo = commit(s.origin)
  const silent = await update(s).done
  assert.equal(silent.status, 1, silent.stderr)
  assert.match(silent.stderr, /listens and does not answer/)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal(existsSync(join(s.home, 'systemctl.log')), false, 'systemd was not asked to restart or anything else')
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [s.first, silentTo].sort(), 'no release was removed')
  rmSync(join(s.home, 'silent'))

  writeFileSync(join(s.home, 'no-bus'), '')
  const second = commit(s.origin)
  const run = await update(s).done
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stderr, /system-host/)
  assert.match(run.stderr, /Failed to connect to bus: No such file or directory/)
  assert.match(run.stderr, /XDG_RUNTIME_DIR/)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
  assert.equal((await ask(s.home)).pid, hostPid)

  rmSync(join(s.home, 'no-bus'))
  const again = await update(s).done
  assert.deepEqual(JSON.parse(again.stdout), { release: second, previous: s.first, restarted: true }, again.stderr)

  // The Host of the release already installed is not ready, and the restart fails.
  for (const file of ['not-ready', 'no-restart']) writeFileSync(join(s.home, file), '')
  const stays = await update(s).done
  assert.equal(stays.status, 1, stays.stderr)
  assert.equal(current(s.home), `releases/${second}`)
  assert.match(stays.stderr, new RegExp(`the Host did not come up on ${second}; current names ${second} and the Host answers, not ready, on it`))
})

test('a branch is the one of the origin, not the one the clone was made with; a commit, a tag and origin/<branch> are themselves, and an empty rev is refused', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  const empty = await update(s, '--to', '').done
  assert.equal(empty.status, 2, empty.stderr)
  assert.match(empty.stderr, /^usage: /)
  assert.deepEqual(readdirSync(s.home), ['source'], 'nothing was changed')

  git(s.origin, 'tag', 'v1')
  git(s.origin, 'tag', 'dev')
  const second = commit(s.origin)
  // A tag of the same name, on the first commit, does not hide the branch.
  git(s.origin, 'branch', 'dev')
  const third = commit(s.origin)
  for (const [rev, target] of [['main', third], ['v1', s.first], ['dev', second], ['origin/dev', second], [third.slice(0, 12), third]] as const) {
    const run = await update(s, '--to', rev).done
    assert.equal(run.status, 0, run.stderr)
    assert.equal(JSON.parse(run.stdout).release, target, rev)
  }
})

test('with the origin gone an update goes on to a full commit that source/ holds whole and says so; to any other rev it switches to no release and gives the words of git', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  const second = commit(s.origin)
  assert.equal((await update(s).done).status, 0)
  rmSync(s.origin, { recursive: true })
  for (const rev of ['main', s.first.slice(0, 12), 'f'.repeat(40)]) {
    const run = await update(s, '--to', rev).done
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, /^host update: git fetch in [^]*does not appear to be a git repository[^]*; no release was switched to$/m, rev)
    assert.doesNotMatch(run.stderr, /^ +at /m, 'no stack')
    assert.equal(current(s.home), `releases/${second}`)
    assert.deepEqual(readdirSync(join(s.home, 'releases')), [second])
  }
  const back = await update(s, '--to', s.first).done
  assert.equal(back.status, 0, back.stderr)
  assert.equal(JSON.parse(back.stdout).release, s.first)
  assert.match(back.stderr, new RegExp(`^host update: git fetch in [^]*does not appear to be a git repository[^]*; going on without it: .*source holds ${s.first}`, 'm'))
  assert.equal(current(s.home), `releases/${s.first}`)

  const tree = git(join(s.home, 'source'), 'rev-parse', `${second}^{tree}`)
  rmSync(join(s.home, 'source', '.git', 'objects', tree.slice(0, 2), tree.slice(2)))
  const broken = await update(s, '--to', second).done
  assert.equal(broken.status, 1, broken.stderr)
  assert.match(broken.stderr, /^host update: git (worktree|reset) in [^]*; no release was switched to$/m)
  assert.doesNotMatch(broken.stderr, /^ +at /m, 'no stack')
  assert.equal(current(s.home), `releases/${s.first}`)
})

test('a remote that accepts and stays silent ends the fetch and the clone at their limits, each named before it starts, a clone that was ended leaves no source/, and nothing that git started goes on', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  // What asks the remote is a child of git, and holds its connection for as long as it runs.
  const connected = new Set<Socket>()
  let connections = 0
  const silent = createServer((socket) => {
    connections++
    connected.add(socket)
    socket.on('error', () => {}).on('close', () => connected.delete(socket)).resume()
  })
  await new Promise<void>((listening) => silent.listen(0, '127.0.0.1', listening))
  t.after(() => silent.close())
  const { port } = silent.address() as AddressInfo
  const root = join(s.home, 'source')
  git(root, 'remote', 'set-url', 'origin', `http://127.0.0.1:${port}/system`)
  // Each has the short limit in turn: one that took the other's would not end in the time of the test.
  const fetched = await launchdUpdate(s, { limits: { fetchMs: 3000, cloneMs: 600_000 } })
  assert.equal(fetched.status, 1, fetched.stderr)
  assert.match(fetched.stderr, /^host update: fetching [^\n]* 3 s[^]*git fetch in .* failed: it took longer than 3 s; no release was switched to$/m)
  assert.equal(connections, 1)
  await until('the end of what the fetch started', () => connected.size === 0, 5000)
  const fresh = join(s.home, '..', 'fresh')
  mkdirSync(fresh, { mode: 0o700 })
  const cloned = await launchdUpdate({ ...s, home: fresh }, { root, limits: { fetchMs: 600_000, cloneMs: 3000 } })
  assert.equal(cloned.status, 1, cloned.stderr)
  assert.match(cloned.stderr, /^host update: cloning [^\n]* 3 s[^]*git clone in .* failed: it took longer than 3 s; nothing was changed$/m)
  assert.equal(connections, 2)
  await until('the end of what the clone started', () => connected.size === 0, 5000)
  assert.deepEqual(readdirSync(fresh).filter((name) => !name.endsWith('.lock')), [])
})

/** The directories of boot trials in the temporary directory `tmp`. */
const trials = (tmp: string) => readdirSync(tmp).filter((name) => name.startsWith('system-trial-')).sort()
const alive = (id: number) => { try { return process.kill(id, 0) } catch { return false } }

test('an update that is ended during its boot trial leaves no copy of the settings, and the next one removes what a killed update left but nothing in use', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  const { tmp } = s
  writeFileSync(join(s.home, '.credentials.yaml'), 'a login')
  assert.equal((await update(s).done).status, 0)
  const other = site(t)
  other.env.TMPDIR = tmp
  const hangs = commit(s.origin, 'hang-check')

  /** An update whose trial has begun: its directory, and the process that boots there. */
  const begun = async () => {
    const before = trials(tmp)
    const run = update(s)
    let name = ''
    let pids: number[] = []
    await until('the trial', () => {
      name = trials(tmp).find((name) => !before.includes(name))!
      pids = readFileSync(join(tmp, name, 'check.pid'), 'utf8').split(' ').map(Number)
      return pids.length === 2
    })
    t.after(() => { try { process.kill(pids[1]!, 'SIGKILL') } catch {} })
    return { ...run, name, check: pids[0]!, sleeper: pids[1]! }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    const run = await begun()
    run.child.kill(signal)
    await run.done
    assert.equal(run.child.signalCode, signal, run.stderr())
    assert.equal(alive(run.check), false, 'the trial has ended too')
    assert.ok(alive(run.sleeper), 'what the trial left behind is not waited for')
    assert.deepEqual(trials(tmp), [], signal)
    assert.equal(current(s.home), `releases/${s.first}`)
  }

  const killed = await begun()
  killed.child.kill('SIGKILL')
  await killed.done
  await until('the killed trial to end', () => !alive(killed.check))
  assert.deepEqual(trials(tmp), [killed.name])
  const running = await begun()
  assert.deepEqual(trials(tmp), [running.name], 'the next update removed it')

  // Beside one that was left: the trial of a running update, one an older release boots in, one that cannot be removed, and other names.
  writeFileSync(join(mkdtempSync(join(tmp, 'system-trial-')), '.credentials.yaml'), 'a login')
  const booting = mkdtempSync(join(tmp, 'system-trial-'))
  const lock = await acquireLock(booting, 'Host')
  mkdirSync(join(tmp, 'system-trial-notes-of-mine'))
  mkdirSync(join(tmp, 'elsewhere'))
  symlinkSync(join(tmp, 'elsewhere'), join(tmp, 'system-trial-linked'))
  const stuck = join(tmp, 'system-trial-stuck1', 'closed')
  mkdirSync(stuck, { recursive: true })
  writeFileSync(join(stuck, 'file'), '')
  chmodSync(stuck, 0o500)
  const kept = [running.name, booting.slice(tmp.length + 1), 'system-trial-notes-of-mine', 'system-trial-linked', 'system-trial-stuck1'].sort()
  // As another user the update removes nothing.
  const all = trials(tmp)
  const stranger = await update({ ...other, env: { ...other.env, NODE_OPTIONS: '--import=data:text/javascript,process.getuid=()=>-1' } }).done
  assert.equal(stranger.status, 0, stranger.stderr)
  assert.deepEqual(trials(tmp), all)
  assert.equal(all.length, kept.length + 1)
  // A lock asks for the real path of its directory once.
  const asks = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const real = fs.realpathSync
fs.realpathSync = (path, ...rest) => {
  if (path === ${JSON.stringify(join(tmp, running.name))}) console.error('asked for a lock of the running trial')
  return real(path, ...rest)
}
syncBuiltinESMExports()`
  const beside = await update({ ...other, env: { ...other.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(asks)}` } }).done
  chmodSync(stuck, 0o700)
  rmSync(join(stuck, '..'), { recursive: true, force: true })
  assert.equal(beside.status, 0, beside.stderr)
  assert.match(beside.stderr, /could not remove .*system-trial-stuck1/)
  assert.equal(beside.stderr.split('asked for a lock of the running trial').length - 1, 1, 'none after the refused one, which its boot could meet')
  assert.deepEqual([...trials(tmp), 'system-trial-stuck1'].sort(), kept)
  assert.ok(existsSync(join(tmp, running.name, '.credentials.yaml')), 'the running trial keeps its files')
  await lock.release()
  running.child.kill('SIGTERM')
  await running.done

  // Around the trial: a signal as its directory is made or removed, and another update that takes the new directory for a leftover.
  const during = async (call: 'mkdtempSync' | 'realpathSync' | 'rmSync', act: string) => {
    const hook = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { ${call}: real, rmSync } = fs
let done = false
fs.${call} = (path, ...rest) => {
  const made = real(path, ...rest)
  if (!done && /system-trial-[^/]*$/.test(path)) { done = true; ${act} }
  return made
}
syncBuiltinESMExports()`
    const env = { ...s.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(hook)}` }
    const run = update({ ...s, env }, '--to', act.includes('kill') && call === 'mkdtempSync' ? hangs : s.first)
    return { ...await run.done, signal: run.child.signalCode }
  }
  const left = ['system-trial-linked', 'system-trial-notes-of-mine']
  rmSync(booting, { recursive: true })
  for (const call of ['mkdtempSync', 'rmSync'] as const) {
    const run = await during(call, `process.kill(process.pid, 'SIGTERM')`)
    assert.equal(run.signal, 'SIGTERM', `${call}: ${run.stderr}`)
    assert.deepEqual(trials(tmp), left, call)
  }
  // Before the update asks for the lock of the directory, and as it does.
  for (const call of ['mkdtempSync', 'realpathSync'] as const) {
    const swept = await during(call, 'rmSync(made, { recursive: true })')
    assert.equal(swept.status, 0, `${call}: ${swept.stderr}`)
    assert.deepEqual(trials(tmp), left)
  }
})

test('a release that does not boot is not switched to, nor one whose install fails or that refuses the settings, and one that boots but does not serve is switched back from', { timeout: 300_000, skip: systemd }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const started = spawn(process.execPath, [join(s.home, 'current', 'packages', 'host', 'bin', 'host.ts'), 'serve'], { env: s.env, detached: true, stdio: 'ignore' })
  started.unref()
  writeFileSync(join(s.home, 'host.pid'), String(started.pid))
  await until('the Host', async () => (await ask(s.home)).ready)
  const before = pid(s.home)

  commit(s.origin, 'fail-check')
  const trial = await update(s).done
  assert.equal(trial.status, 1)
  assert.match(trial.stderr, /does not boot/)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal(pid(s.home), before, 'the Host was not restarted')
  assert.deepEqual(readdirSync(s.tmp), [], 'neither the trial that passed nor the one that failed leaves its directory')

  commit(s.origin, 'fail-install')
  const uninstalled = await update(s).done
  assert.equal(uninstalled.status, 1, uninstalled.stderr)
  assert.match(uninstalled.stderr, /the install in .* failed \(exit 1\)/)
  assert.equal(current(s.home), `releases/${s.first}`)

  // The release boots, but not with the settings of this home.
  writeFileSync(join(s.home, 'cordis.patch.yml'), '# refused-setting\n')
  commit(s.origin)
  const unfit = await update(s).done
  assert.equal(unfit.status, 1, unfit.stderr)
  assert.match(unfit.stderr, /does not boot.*refuses the settings/)
  assert.equal(current(s.home), `releases/${s.first}`)
  rmSync(join(s.home, 'cordis.patch.yml'))

  commit(s.origin, 'unmounted-check')
  const rows = await update(s).done
  assert.equal(rows.status, 1)
  assert.match(rows.stderr, /does not boot.*row-down/)
  assert.doesNotMatch(rows.stderr, /row-up|private-/)

  const broken = commit(s.origin, 'fail-serve')
  const began = Date.now()
  const failed = await update(s).done
  assert.ok(Date.now() - began < 60_000, 'a release that exits at start is given up on at once, not after the five minutes')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, new RegExp(`${broken}.*${s.first}.*current names ${s.first}.*answers`))
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', s.first), 'the Host answers from the previous release')
})

test('a release directory that is not what its commit holds is replaced, unless current names it', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  const second = commit(s.origin)
  const third = commit(s.origin)
  const dir = (id: string) => join(s.home, 'releases', id)
  const holds = (id: string) => git(dir(id), 'rev-parse', 'HEAD') === id && git(dir(id), 'status', '--porcelain', '--untracked-files=no') === ''
  assert.equal((await update(s, '--to', s.first).done).status, 0)

  // Not a worktree at all.
  mkdirSync(dir(second), { recursive: true })
  writeFileSync(join(dir(second), 'half'), '')
  const plain = await update(s, '--to', second).done
  assert.equal(plain.status, 0, plain.stderr)
  assert.ok(holds(second) && !existsSync(join(dir(second), 'half')))

  // A worktree at the commit with a tracked file changed; it is `previous`, so it is kept, and current names the other.
  assert.equal((await update(s, '--to', third).done).status, 0)
  writeFileSync(join(dir(second), 'version'), 'changed')
  const changed = await update(s, '--to', second).done
  assert.equal(changed.status, 0, changed.stderr)
  assert.ok(holds(second))
  assert.equal(current(s.home), `releases/${second}`)

  // The release current names is never removed.
  writeFileSync(join(dir(second), 'version'), 'changed')
  const installs = readFileSync(join(s.home, 'corepack.log'), 'utf8')
  const refused = await update(s, '--to', second).done
  assert.equal(refused.status, 1, refused.stderr)
  assert.ok(refused.stderr.includes(second), 'the reason names the release')
  assert.equal(readFileSync(join(s.home, 'corepack.log'), 'utf8'), installs, 'nothing was installed')
  assert.equal(readFileSync(join(dir(second), 'version'), 'utf8'), 'changed')
  assert.equal(current(s.home), `releases/${second}`)

  // A directory deleted by hand, its registration left in source/: installed again.
  rmSync(dir(third), { recursive: true })
  const deleted = await update(s, '--to', third).done
  assert.equal(deleted.status, 0, deleted.stderr)
  assert.ok(holds(third))

  // A worktree of source/ whose HEAD is another commit: replaced.
  git(s.home + '/source', 'worktree', 'remove', '--force', '--force', dir(second))
  git(s.home + '/source', 'worktree', 'add', '--quiet', '--detach', dir(second), s.first)
  const other = await update(s, '--to', second).done
  assert.equal(other.status, 0, other.stderr)
  assert.ok(holds(second))

  // An unchanged worktree at the commit of another clone of the origin: replaced by one of source/.
  git(s.home + '/source', 'worktree', 'remove', '--force', '--force', dir(third))
  const clone = join(s.home, '..', 'clone')
  git(s.home, 'clone', '--quiet', s.origin, clone)
  git(clone, 'worktree', 'add', '--quiet', '--detach', dir(third), third)
  const foreign = await update(s, '--to', third).done
  assert.equal(foreign.status, 0, foreign.stderr)
  assert.ok(holds(third))
  assert.equal(realpathSync(git(dir(third), 'rev-parse', '--path-format=absolute', '--git-common-dir')), realpathSync(join(s.home, 'source', '.git')))
})

/** A fake Host of the home started by hand from `current`, or from the checkout `root`; `host.pid` is written only when the stand-in `systemctl` is to know it. */
async function startHost(s: Site, known: boolean, root = join(s.home, 'current')): Promise<number> {
  const child = spawn(process.execPath, [join(root, 'packages', 'host', 'bin', 'host.ts'), 'serve'], { env: s.env, detached: true, stdio: 'ignore' })
  child.unref()
  if (known) writeFileSync(join(s.home, 'host.pid'), String(child.pid))
  else strays.add(child.pid!)
  await until('the Host', async () => (await ask(s.home)).ready)
  return child.pid!
}
const strays = new Set<number>()

test('a Host the unit does not run is not restarted, whether or not it reports its root and pid; one that is not ready, names no root or runs from a checkout has no release removed', { timeout: 300_000, skip: systemd }, async (t) => {
  t.after(() => {
    for (const id of strays) try { process.kill(id, 'SIGKILL') } catch {}
    strays.clear()
  })
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const hostPid = await startHost(s, false)
  const old = join(s.home, 'releases', s.first)
  const second = commit(s.origin)
  const run = await update(s).done
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { release: second, previous: s.first, restarted: false })
  assert.equal(current(s.home), `releases/${second}`)
  assert.match(run.stderr, new RegExp(`Host of this home \\(pid ${hostPid}\\) is not the unit system-host`))
  assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
  const status = await ask(s.home)
  assert.deepEqual([status.pid, status.root], [hostPid, old], 'the Host runs on, from the old release')

  // A Host that is not ready does not show that its release works: no release is removed.
  writeFileSync(join(s.home, 'not-ready'), '')
  const unready = commit(s.origin)
  const beside = await update(s).done
  assert.deepEqual(JSON.parse(beside.stdout), { release: unready, previous: s.first, restarted: false }, beside.stderr)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [s.first, second, unready].sort(), 'an answer that is not ready removes nothing')
  rmSync(join(s.home, 'not-ready'))

  // A Host that predates `root` and `pid` is treated the same way, and which release it serves from is not known.
  writeFileSync(join(s.home, 'legacy'), '')
  const third = commit(s.origin)
  const legacy = await update(s).done
  assert.equal(legacy.status, 0, legacy.stderr)
  assert.deepEqual(JSON.parse(legacy.stdout), { release: third, previous: unready, restarted: false })
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [s.first, second, unready, third].sort(), 'the release this Host runs from is kept')
  assert.match(legacy.stderr, /not the unit system-host/)

  // A ready Host in a checkout shows nothing about a release. It falls silent once the update has switched.
  rmSync(join(s.home, 'legacy'))
  process.kill(hostPid)
  await until('the end of the Host', () => ask(s.home).then(() => false, () => true))
  await startHost(s, false, join(s.home, 'source'))
  commit(s.origin)
  appendFileSync(join(s.origin, 'packages', 'host', 'src', 'release.ts'), `(await import('node:fs')).writeFileSync(${JSON.stringify(join(s.home, 'silent'))}, '3')\n`)
  git(s.origin, 'commit', '--quiet', '--all', '--amend', '--no-edit')
  const fourth = git(s.origin, 'rev-parse', 'HEAD')
  const checkout = await update(s).done
  assert.deepEqual(JSON.parse(checkout.stdout), { release: fourth, previous: third, restarted: false }, checkout.stderr)
  assert.match(checkout.stderr, /runs from the checkout/)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [s.first, second, unready, third, fourth].sort(), 'a Host in a checkout has no release removed')
  assert.match(checkout.stderr, /no Host answers/, 'a Host that listens and stays silent does not answer')
  assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
})

test('a unit that starts another release than current fails the update within seconds and current goes back', { timeout: 300_000, skip: systemd }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  await startHost(s, true)
  const old = join(s.home, 'releases', s.first)
  writeFileSync(join(s.home, 'start-root'), old)
  commit(s.origin)
  const began = Date.now()
  const run = await update(s).done
  assert.ok(Date.now() - began < 60_000, 'the wait for a Host from another root is cut short')
  assert.equal(run.status, 1, run.stderr)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).root, old)
})

test('the release a failed update goes back to is the one the Host runs, not the one current names', { timeout: 300_000, skip: systemd }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  await startHost(s, true)
  const second = commit(s.origin)
  assert.equal((await update(s).done).status, 0)
  // The Host runs `second`; an update killed between its switch and its restart left current naming `first`.
  const link = join(s.home, 'current')
  rmSync(link)
  symlinkSync(join('releases', s.first), link)
  commit(s.origin, 'fail-serve')
  const failed = await update(s).done
  assert.equal(failed.status, 1, failed.stderr)
  assert.equal(current(s.home), `releases/${second}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second))
  assert.ok(readdirSync(join(s.home, 'releases')).includes(second), 'the release the Host runs was not pruned')
})

/**
 * `update` as macOS runs it, on any system: the platform and a clock forty times as fast, for its sleeps and for the time its
 * asks take, are what it is given, so the five minutes it waits for a Host pass in seconds; so are the limits of the fetch and the clone. The commands are the stand-ins on PATH.
 */
function launchdUpdate(s: Site, { root = resolve(import.meta.dirname, '..', '..', '..'), limits }: { root?: string; limits?: UpdateInput['limits'] } = {}): Promise<Run> {
  const script = `import { update } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '..', 'src', 'release.ts')).href)}
const [home, root, limits] = process.argv.slice(1)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms / 40))
const now = performance.now.bind(performance)
performance.now = () => now() * 40
try { console.log(JSON.stringify(await update({ home, root, platform: 'darwin', sleep, limits: JSON.parse(limits) }))) } catch (error) { console.error(error.message); process.exitCode = 1 }`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, s.home, root, JSON.stringify(limits ?? null)], { env: s.env, timeout: 240_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  return new Promise((finished) => child.on('close', (status) => finished({ status, stdout, stderr })))
}

/** Make the stand-in `launchctl` fail the prints these patterns name (`<switch>.<n>`), counted from here. */
function silence(s: Site, patterns: string): void {
  writeFileSync(join(s.home, 'silent-prints'), patterns)
  rmSync(join(s.home, 'prints'), { force: true })
}

const launchctlCalls = (home: string) => [...new Set(readFileSync(join(home, 'launchctl.log'), 'utf8').trim().split('\n'))]

test('under launchd an update ends the Host for launchd to start the new release, and goes back when that does not come up; one print that fails at either restart is asked again', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const before = await startHost(s, true)
  const second = commit(s.origin)
  silence(s, '1.1')
  const run = await launchdUpdate(s)
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { release: second, previous: s.first, restarted: true })
  const status = await ask(s.home)
  assert.equal(status.root, join(s.home, 'releases', second))
  assert.notEqual(status.pid, before)

  const hung = commit(s.origin, 'hang-serve')
  silence(s, '2.1')
  const ended = await launchdUpdate(s)
  assert.equal(ended.status, 1, ended.stderr)
  assert.match(ended.stderr, new RegExp(`did not come up on ${hung}; .*current names ${second} and the Host answers on it`))
  assert.equal(current(s.home), `releases/${second}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second), 'the release that hangs was ended')

  const broken = commit(s.origin, 'fail-serve')
  const failed = await launchdUpdate(s)
  assert.equal(failed.status, 1, failed.stderr)
  assert.match(failed.stderr, new RegExp(`did not come up on ${broken}; the update is back on ${second}, and current names ${second} and the Host answers on it`))
  assert.equal(current(s.home), `releases/${second}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second), 'the Host answers from the previous release')

  const erring = commit(s.origin, 'error-serve')
  const refused = await launchdUpdate(s)
  assert.equal(refused.status, 1, refused.stderr)
  assert.match(refused.stderr, new RegExp(`did not come up on ${erring}; the update is back on ${second}, and current names ${second} and the Host answers on it`))
  assert.equal(current(s.home), `releases/${second}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second))

  assert.deepEqual(launchctlCalls(s.home), ['print system/system-host'], 'nothing that needs root was asked')
  assert.equal(existsSync(join(s.home, 'systemctl.log')), false)
})

test('an update that launchd gives no pid line says what launchctl said, and that the Host still answers on the release before', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const hostPid = await startHost(s, true)
  const target = commit(s.origin)
  const faults = [['silent-prints', '*', /launchctl said: Could not find service "system-host"/], ['no-pid', '', /launchctl said: it printed no pid line: .*state = not running/s]] as const
  for (const [fault, text, said] of faults) {
    writeFileSync(join(s.home, fault), text)
    const run = await launchdUpdate(s)
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, said)
    assert.match(run.stderr, /nothing was changed/)
    assert.doesNotMatch(run.stderr, /could not be asked/, 'launchctl may have answered')
    assert.equal(current(s.home), `releases/${s.first}`)
    assert.equal((await ask(s.home)).pid, hostPid, 'the Host was not ended')
    rmSync(join(s.home, fault))
  }

  // No answer from the switch on: neither restart was made, and the same Host still serves.
  silence(s, '[12].*')
  const run = await launchdUpdate(s)
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stderr, new RegExp(`could not be confirmed on ${target}; current names ${s.first} and the Host answers on it; .*launchctl said: Could not find service "system-host"`))
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).pid, hostPid, 'the Host was not ended')

  // No answer only while current names the new release: the restart going back is made and confirmed.
  silence(s, '1.*')
  const recovered = await launchdUpdate(s)
  assert.equal(recovered.status, 1, recovered.stderr)
  assert.match(recovered.stderr, new RegExp(`could not be confirmed on ${target}; current names ${s.first} and the Host answers on it; .*launchctl said: Could not find service "system-host"`))
  assert.equal(current(s.home), `releases/${s.first}`)
  const status = await ask(s.home)
  assert.equal(status.root, join(s.home, 'releases', s.first))
  assert.notEqual(status.pid, hostPid)
})

test('an update that could not restart the Host going back names the release that answers, or says that none does', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  await startHost(s, true)
  // Only the first print after the switch is answered: the Host was restarted on a good release, and stays there.
  const second = commit(s.origin)
  silence(s, '1.[!1] 1.??* 2.*')
  const serves = await launchdUpdate(s)
  assert.equal(serves.status, 1, serves.stderr)
  assert.match(serves.stderr, new RegExp(`could not be confirmed on ${second}; current names ${s.first} and the Host answers on ${join(s.home, 'releases', second)}; .*launchctl said: Could not find`))
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second))

  // The Host that stays on a release which answers with an error: the last ask does not replace the message.
  const erring = commit(s.origin, 'error-serve')
  silence(s, '1.[!1] 1.??* 2.*')
  const errs = await launchdUpdate(s)
  assert.equal(errs.status, 1, errs.stderr)
  assert.match(errs.stderr, new RegExp(`could not be confirmed on ${erring}; current names ${second} and the Host does not answer on it; `))
  assert.equal(current(s.home), `releases/${second}`)

  // The Host of the erring release is ended for one that answers, as an operator would.
  process.kill(pid(s.home), 'SIGKILL')
  await startHost(s, true)
  const hung = commit(s.origin, 'hang-serve')
  silence(s, '2.*')
  const hangs = await launchdUpdate(s)
  assert.equal(hangs.status, 1, hangs.stderr)
  assert.match(hangs.stderr, new RegExp(`could not be confirmed on ${hung}; current names ${second} and the Host does not answer on it; .*launchctl said: Could not find`))
  assert.equal(current(s.home), `releases/${second}`)
})

test('the wait for a restarted Host asks again after an error or a reply it cannot read, takes one that is ready after 90 seconds, and its limit counts the time its asks take', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-wait-'))
  let clock = 0
  let asks = 0
  let readyAt = Infinity
  const status = (ready: boolean) => ({ result: { ready, root: '/h/releases/new', pid: 4321, works: { running: 0 } } })
  const replies: (object | string)[] = ['not JSON', { error: { code: -32601, message: 'unknown' } }, { error: { code: -32603, message: 'internal' } }, status(true)]
  const host = createServer((socket) => socket.once('data', () => {
    asks++
    clock += 2000
    const reply = replies.shift() ?? status(clock >= readyAt)
    socket.end(`${typeof reply === 'string' ? reply : JSON.stringify(reply)}\n`)
  }))
  t.after(() => {
    host.close()
    rmSync(home, { recursive: true, force: true })
  })
  await new Promise<void>((listening) => host.listen(socketPath(home), listening))
  const service = serviceFor('linux', {
    capture: async () => ((clock += 1000), { code: 0, stdout: '4321\n', stderr: '', missing: false }),
    run: () => assert.fail(),
    signal: () => assert.fail(),
    sleep: () => assert.fail(),
  })
  const wait = () => ready(service, home, '/h/releases/new', async (ms) => void (clock += ms), () => clock)

  assert.equal(await wait(), true)
  assert.equal(asks, 4)
  clock = 0
  readyAt = 90_000
  assert.equal(await wait(), true, 'a Host that is ready after 90 s is up')
  clock = 0
  readyAt = Infinity
  assert.equal(await wait(), false)
  assert.ok(clock >= 300_000 && clock <= 303_500, `the wait took ${clock} ms, one round is 3500 ms`)
})

test('under launchd a release that exits at start did not come up whatever the last print of the wait names; it is unconfirmed when that print fails or none names a process', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-ready-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const prints = {
    pid: { code: 0, stdout: '\tpid = 4321\n', stderr: '', missing: false },
    none: { code: 0, stdout: 'state = not running\n', stderr: '', missing: false },
    fails: { code: 113, stdout: '', stderr: 'E1', missing: false },
  }
  type Print = keyof typeof prints
  /** The message when the wait's prints begin with `begins`, go on with `none` and end with `last`; no Host answers in `home`. */
  const says = async (begins: Print[], last: Print) => {
    let waited = 0
    const service = serviceFor('darwin', {
      capture: async () => prints[waited === 299_500 ? last : (begins[waited / 500] ?? 'none')],
      run: () => assert.fail(),
      signal: () => assert.fail(),
      sleep: () => assert.fail(),
    })
    // A clock that stands still: only the sleeps count towards the limit, so the number of prints is exact.
    const came = await ready(service, home, '/h/releases/new', async (ms) => void (waited += ms), () => 0)
    assert.equal(waited, 300_000, 'the print at 299.5 s was the last')
    return notUp({ service, commit: 'new', to: '/h/releases/old', came, back: true, status: undefined })
  }
  const failed = 'the Host did not come up on new; the update is back on old, and current names old and the Host answers on it'
  const unsure = (said: string) => `the Host could not be confirmed on new; current names old and the Host answers on it; launchd named no process of the job system-host (launchctl said: ${said})`
  assert.equal(await says(['pid'], 'pid'), failed)
  assert.equal(await says(['pid'], 'none'), failed)
  assert.equal(await says(['pid', 'fails'], 'none'), failed, 'a print that failed in between does not make the output unreadable')
  assert.equal(await says(['pid'], 'fails'), unsure('E1'))
  assert.equal(await says(['fails'], 'none'), unsure('it printed no pid line: "state = not running"'))
})

test('a failed update says what is known of its two restarts, and which release answers', () => {
  const given = { capture: () => assert.fail(), run: () => assert.fail(), signal: () => assert.fail(), sleep: () => assert.fail() }
  const [old, target] = ['/h/releases/old', '/h/releases/new']
  const on = (root?: string, ready = true) => ({ ready, root, works: { running: 0 } })
  const [first, second] = [{ unknown: 'E1' }, { unknown: 'E2' }]
  const lost = (said: string) => `; launchd named no process of the job system-host (launchctl said: ${said})`
  const says = (platform: 'darwin' | 'linux', came: Known, back: Known | undefined, status?: ReturnType<typeof on>) =>
    notUp({ service: serviceFor(platform, given), commit: 'new', to: back === undefined ? undefined : old, came, back, status })

  const failed = 'the Host did not come up on new; the update is back on old, and current names old and the Host '
  const unsure = 'the Host could not be confirmed on new; current names old and the Host '
  assert.equal(says('darwin', false, true), `${failed}answers on it`)
  assert.equal(says('darwin', false, false), `${failed}does not answer on it`)
  assert.equal(says('darwin', false, false, on(old, false)), `${failed}answers, not ready, on it`)
  assert.equal(says('darwin', false, second, on(old)), `${unsure}answers on it${lost('E2')}`)
  assert.equal(says('darwin', first, true), `${unsure}answers on it${lost('E1')}`)
  assert.equal(says('darwin', first, false), `${unsure}does not answer on it${lost('E1')}`)
  assert.equal(says('darwin', first, second, on(target)), `${unsure}answers on ${target}${lost('E2')}`)
  assert.equal(says('darwin', first, second, on()), `${unsure}answers on a release it does not name${lost('E2')}`)
  // No earlier release to go back to.
  assert.equal(says('darwin', false, undefined), 'the Host did not come up on new; the update is back on nothing, and current names nothing and the Host does not answer on it')
  assert.equal(says('darwin', first, undefined, on(target, false)), `the Host could not be confirmed on new; current names nothing and the Host answers, not ready, on ${target}${lost('E1')}`)

  assert.equal(says('linux', first, true), `${failed}answers on it`)
  assert.equal(says('linux', false, second), `${failed}does not answer on it`)
  // The release already installed: there was nothing to go back to, and `current` names it still.
  assert.equal(notUp({ service: serviceFor('linux', given), commit: 'old', to: old, came: false, back: undefined, status: undefined }), 'the Host did not come up on old; current names old and the Host does not answer on it')
})

test('a root under <home>/releases is a release of the home, and a unit from one serves current', () => {
  const home = '/srv/home'
  assert.equal(inRelease(home, `${home}/releases/${'a'.repeat(40)}`), true)
  assert.equal(inRelease(home, '/srv/checkout'), false)
  assert.equal(inRelease(home, `${home}/releases`), false)
  assert.equal(inRelease(home, `${home}/releases-old/x`), false)
  const unit = (root: string) => unitText({ node: '/n/node', launcher: unitLauncher(home, root, '/srv/checkout/packages/host/bin/host.ts'), path: '/usr/bin', home })
  assert.match(unit(`${home}/releases/${'a'.repeat(40)}`), /ExecStart="\/n\/node" "\/srv\/home\/current\/packages\/host\/bin\/host\.ts" serve/)
  assert.match(unit('/srv/checkout'), /"\/srv\/checkout\/packages\/host\/bin\/host\.ts" serve/)
})
})
