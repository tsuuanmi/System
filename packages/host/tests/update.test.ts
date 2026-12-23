/**
 * `host update` run for real on a scratch home against a scratch origin whose commits are fake releases
 * (`tests/fixtures/release`). `corepack`, `systemctl` and `launchctl` are stand-ins first on PATH; the Hosts the tests start are the
 * fake release's `serve`, which answers `host.status` through the real socket module.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, type TestContext } from 'node:test'
import { call, socketPath } from '@system/api/socket'
import { inRelease, launcherText, unitLauncher } from '../src/release.ts'
import { unitText } from '../src/unit.ts'

const fixtures = resolve(import.meta.dirname, 'fixtures')
const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const GIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }

function git(dir: string, ...args: string[]): string {
  const run = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT } })
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

let counter = 0
/** A new commit on the origin's `main`: the fake release, plus the marker files asked for. */
function commit(origin: string, ...markers: string[]): string {
  for (const name of readdirSync(origin)) if (name !== '.git') rmSync(join(origin, name), { recursive: true })
  cpSync(join(fixtures, 'release'), origin, { recursive: true })
  writeFileSync(join(origin, 'version'), String(++counter))
  for (const marker of markers) writeFileSync(join(origin, marker), '')
  const releaseModule = join(origin, 'packages', 'host', 'src', 'release.ts')
  if (markers.includes('missing-launcher-module')) rmSync(releaseModule)
  if (markers.includes('missing-launcher-export')) writeFileSync(releaseModule, 'export {}\n')
  if (markers.includes('throwing-launcher')) writeFileSync(releaseModule, 'export function launcherText() { throw new Error("no launcher") }\n')
  if (markers.includes('empty-launcher')) writeFileSync(releaseModule, 'export function launcherText() { return "" }\n')
  git(origin, 'add', '--all')
  git(origin, 'commit', '--quiet', '-m', `release ${counter}`)
  return git(origin, 'rev-parse', 'HEAD')
}

/** A scratch home (its name has a space and a quote) with `source/` cloned from a scratch origin holding one release. */
function site(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-update-')))
  const home = join(dir, "h o'me")
  const origin = join(dir, 'origin')
  mkdirSync(home, { mode: 0o700 })
  mkdirSync(origin)
  git(origin, 'init', '--quiet', '--initial-branch=main')
  const first = commit(origin)
  git(dir, 'clone', '--quiet', origin, join(home, 'source'))
  const env = { ...process.env, SYSTEM_HOME: home, PATH: `${join(fixtures, 'bin')}:${process.env.PATH}`, FAKE_SOCKET_MODULE: resolve(import.meta.dirname, '..', '..', 'api', 'src', 'socket.ts') }
  t.after(() => {
    try {
      process.kill(Number(readFileSync(join(home, 'host.pid'), 'utf8')), 'SIGKILL')
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  return { home, origin, first, env }
}

type Site = ReturnType<typeof site>
interface Run { status: number | null; stdout: string; stderr: string }

/** `host update` as a child process; the promise settles when it exits, and a run that never ends is killed and fails. */
function update(s: Site, ...args: string[]): { done: Promise<Run>; stderr(): string } {
  const child = spawn(process.execPath, [launcher, 'update', ...args], { env: s.env, timeout: 240_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const done = new Promise<Run>((finished) => child.on('close', (status) => finished({ status, stdout, stderr })))
  return { done, stderr: () => stderr }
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

test('a first update installs a release and writes a launcher that runs it; one that cannot write it says which release current names', async (t) => {
  const s = site(t)
  const run = await update(s).done
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { release: s.first, previous: null, restarted: false })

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

test('an update waits for the running Works, then restarts the Host on the new release; older releases are pruned and --to goes back', { timeout: 300_000, skip: systemd }, async (t) => {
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

  // One status the Host leaves unanswered does not end the wait.
  writeFileSync(join(s.home, 'silent'), '1')
  writeFileSync(join(s.home, 'running'), '0')
  const done = await waiting.done
  assert.equal(done.status, 0, done.stderr)
  assert.deepEqual(JSON.parse(done.stdout), { release: second, previous: s.first, restarted: true })
  assert.equal((await ask(s.home)).root, root(second), 'the Host answers from the new release')
  assert.notEqual(pid(s.home), firstPid)
  const secondLauncher = readFileSync(join(s.home, 'bin', 'system'), 'utf8')

  const third = commit(s.origin)
  assert.equal((await update(s).done).status, 0)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third].sort(), 'the first release is gone, the second is kept')
  const back = await update(s, '--to', second).done
  assert.deepEqual(JSON.parse(back.stdout), { release: second, previous: third, restarted: true }, back.stderr)
  assert.equal((await ask(s.home)).root, root(second))
  const backLauncher = readFileSync(join(s.home, 'bin', 'system'), 'utf8')
  assert.match(backLauncher, new RegExp(`# Fixture release ${readFileSync(join(root(second), 'version'), 'utf8')}\n`), 'going back writes that release\'s launcher')
  assert.equal(backLauncher, secondLauncher)

  // `previous` is never the target: current is pointed at the other release, and the Host runs the target.
  rmSync(join(s.home, 'current'))
  symlinkSync(join('releases', third), join(s.home, 'current'))
  const same = await update(s, '--to', second).done
  assert.deepEqual(JSON.parse(same.stdout), { release: second, previous: third, restarted: false }, same.stderr)
  assert.deepEqual(readdirSync(join(s.home, 'releases')).sort(), [second, third].sort(), 'the other release is kept')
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
})

test('a release that does not boot is not switched to, and one that boots but does not serve is switched back from', { timeout: 300_000, skip: systemd }, async (t) => {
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

  commit(s.origin, 'unmounted-check')
  const rows = await update(s).done
  assert.equal(rows.status, 1)
  assert.match(rows.stderr, /does not boot.*row-down/)
  assert.doesNotMatch(rows.stderr, /row-up|private-/)

  const broken = commit(s.origin, 'fail-serve')
  const began = Date.now()
  const failed = await update(s).done
  assert.ok(Date.now() - began < 60_000, 'a release that exits at start is given up on at once, not after the minute')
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

/** A fake Host of the home started by hand from `current`; `host.pid` is written only when the stand-in `systemctl` is to know it. */
async function startHost(s: Site, known: boolean): Promise<number> {
  const child = spawn(process.execPath, [join(s.home, 'current', 'packages', 'host', 'bin', 'host.ts'), 'serve'], { env: s.env, detached: true, stdio: 'ignore' })
  child.unref()
  if (known) writeFileSync(join(s.home, 'host.pid'), String(child.pid))
  else strays.add(child.pid!)
  await until('the Host', async () => (await ask(s.home)).ready)
  return child.pid!
}
const strays = new Set<number>()

test('a Host the unit does not run is not restarted, whether or not it reports its root and pid', { timeout: 300_000, skip: systemd }, async (t) => {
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

  // A Host that predates `root` and `pid` is treated the same way.
  writeFileSync(join(s.home, 'legacy'), '')
  const third = commit(s.origin)
  const legacy = await update(s).done
  assert.equal(legacy.status, 0, legacy.stderr)
  assert.deepEqual(JSON.parse(legacy.stdout), { release: third, previous: second, restarted: false })
  assert.match(legacy.stderr, /not the unit system-host/)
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
 * `update` as macOS runs it, on any system: the platform and a clock five times as fast are what it is given, so the
 * minute it waits for a Host passes in seconds. The commands are the stand-ins on PATH.
 */
function launchdUpdate(s: Site): Promise<Run> {
  const script = `import { update } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '..', 'src', 'release.ts')).href)}
const [home, root] = process.argv.slice(1)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms / 5))
try { console.log(JSON.stringify(await update({ home, root, platform: 'darwin', sleep }))) } catch (error) { console.error(error.message); process.exitCode = 1 }`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, s.home, resolve(import.meta.dirname, '..', '..', '..')], { env: s.env, timeout: 240_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  return new Promise((finished) => child.on('close', (status) => finished({ status, stdout, stderr })))
}

const launchctlCalls = (home: string) => [...new Set(readFileSync(join(home, 'launchctl.log'), 'utf8').trim().split('\n'))]

test('under launchd an update ends the Host for launchd to start the new release, and goes back when that does not come up', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const before = await startHost(s, true)
  const second = commit(s.origin)
  const run = await launchdUpdate(s)
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), { release: second, previous: s.first, restarted: true })
  const status = await ask(s.home)
  assert.equal(status.root, join(s.home, 'releases', second))
  assert.notEqual(status.pid, before)

  const broken = commit(s.origin, 'fail-serve')
  const failed = await launchdUpdate(s)
  assert.equal(failed.status, 1, failed.stderr)
  assert.match(failed.stderr, new RegExp(`${broken}.*${second}.*current names ${second}.*answers`))
  assert.equal(current(s.home), `releases/${second}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', second), 'the Host answers from the previous release')

  assert.deepEqual(launchctlCalls(s.home), ['print system/system-host'], 'nothing that needs root was asked')
  assert.equal(existsSync(join(s.home, 'systemctl.log')), false)
})

test('an update that launchd gives no pid line says what launchctl said, and claims nothing about the Host', { timeout: 300_000 }, async (t) => {
  const s = site(t)
  assert.equal((await update(s).done).status, 0)
  const hostPid = await startHost(s, true)
  const target = commit(s.origin)
  for (const [fault, said] of [['no-job', /launchctl said: Could not find service "system-host"/], ['no-pid', /launchctl said: it printed no pid line: .*state = not running/s]] as const) {
    writeFileSync(join(s.home, fault), '')
    const run = await launchdUpdate(s)
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, said)
    assert.match(run.stderr, /nothing was changed/)
    assert.equal(current(s.home), `releases/${s.first}`)
    assert.equal((await ask(s.home)).pid, hostPid, 'the Host was not ended')
    rmSync(join(s.home, fault))
  }

  // Answered before the switch and not after it: the same Host still serves, and what launchctl said is all there is to tell.
  writeFileSync(join(s.home, 'unload-at-switch'), current(s.home))
  const run = await launchdUpdate(s)
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stderr, /launchctl said: Could not find service "system-host".*it is not known which process runs/)
  assert.doesNotMatch(run.stderr, /does not answer/)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).pid, hostPid, 'the Host was not ended')
  rmSync(join(s.home, 'unload-at-switch'))
  rmSync(join(s.home, 'no-job'))

  // Silent only while current names the new release: the Host is known to answer on the earlier one, and nothing is known of it on the new one.
  writeFileSync(join(s.home, 'silent-when-switched'), current(s.home))
  const recovered = await launchdUpdate(s)
  assert.equal(recovered.status, 1, recovered.stderr)
  assert.match(recovered.stderr, new RegExp(`could not be confirmed on ${target}.*current names ${s.first} and the Host answers on it.*launchctl said: Could not find service "system-host"`))
  assert.doesNotMatch(recovered.stderr, /did not come up|not known which process/)
  assert.equal(current(s.home), `releases/${s.first}`)
  assert.equal((await ask(s.home)).root, join(s.home, 'releases', s.first))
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
