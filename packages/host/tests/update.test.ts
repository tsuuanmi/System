/**
 * `host update` run for real on a scratch home against a scratch origin whose commits are fake releases
 * (`tests/fixtures/release`). `corepack`, `systemctl` and `launchctl` are stand-ins first on PATH; the Hosts the tests start are the
 * fake release's `serve`, which answers `host.status` through the real socket module.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  chmodSync,
  existsSync,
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
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, test, type TestContext } from 'node:test'
import { call, socketPath } from '@system/api/socket'
import { acquireLock } from '../src/lock.ts'
import { inRelease, launcherText, ready, unitLauncher, type UpdateInput } from '../src/release.ts'
import { serviceFor } from '../src/service.ts'
import { unitText } from '../src/unit.ts'
import { commit, git } from './fixtures/origin.ts'
import { lives } from './support/wait.ts'

const fixtures = resolve(import.meta.dirname, 'fixtures')
const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
/**
 * A scratch home (its name has a space and a quote, unless `name` gives another) with `source/` cloned from a scratch origin
 * holding one release. The home directory of its user is the directory it is in.
 */
function site(t: TestContext, name = "h o'me") {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-update-')))
  const home = join(dir, name)
  const origin = join(dir, 'origin')
  // An update removes old trials from the temporary directory, so each test has its own.
  const tmp = join(dir, 'tmp')
  mkdirSync(home, { mode: 0o700 })
  for (const path of [origin, tmp]) mkdirSync(path)
  git(origin, 'init', '--quiet', '--initial-branch=main')
  const first = commit(origin)
  git(dir, 'clone', '--quiet', origin, join(home, 'source'))
  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: dir,
    SYSTEM_HOME: home,
    TMPDIR: tmp,
    PATH: `${join(fixtures, 'bin')}:${process.env.PATH}`,
    FAKE_SOCKET_MODULE: resolve(import.meta.dirname, '..', '..', 'api', 'src', 'socket.ts'),
  }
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
  return { dir, home, origin, first, env, tmp }
}

/** Kills every process started with this Host home, whoever its parent is by now, and returns how many there were. Linux alone tells them. */
function killOfHome(home: string): number {
  if (process.platform !== 'linux') return 0
  return readdirSync('/proc')
    .filter((name) => /^\d+$/.test(name))
    .filter((name) => {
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
interface Run {
  status: number | null
  stdout: string
  stderr: string
}

/** `node` with these arguments and the environment of the site; the promise settles when it exits, and a run that never ends is killed and fails. */
function node(s: Site, ...args: string[]): { done: Promise<Run>; stderr(): string; child: ChildProcess } {
  const child = spawn(process.execPath, args, { env: s.env, timeout: 240_000, killSignal: 'SIGKILL' })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const done = new Promise<Run>((finished) => child.on('close', (status) => finished({ status, stdout, stderr })))
  return { done, stderr: () => stderr, child }
}

const update = (s: Site, ...args: string[]) => node(s, launcher, 'update', ...args)

/** The site with a module that an update, and each `node` it starts, runs first. */
const hooked = (s: Site, code: string): Site => ({ ...s, env: { ...s.env, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(code)}` } })

/**
 * The site with a quicker clock for two waits: a pause of 1 s passes in `pause` ms, and an ask limited to 3 s gives up after
 * 500 ms while the file `silent` says that the Host leaves it unanswered. Any other limit is as it is, so a Host has its time to answer.
 * The pauses are also the time a Host that went away has to come back: an update whose Host returns takes them whole.
 */
const quick = (s: Site, pause = 100) =>
  hooked(
    s,
    `import { readFileSync } from 'node:fs'
const real = setTimeout
const silent = () => { try { return Number(readFileSync(${JSON.stringify(join(s.home, 'silent'))}, 'utf8')) > 0 } catch { return false } }
globalThis.setTimeout = (act, ms, ...rest) => real(act, ms === 1000 ? ${pause} : ms === 3000 && silent() ? 500 : ms, ...rest)`,
  )

const ask = (home: string) => call(socketPath(home), 'host.status', {}, { timeoutMs: 30_000 })

async function until(what: string, ok: () => boolean | Promise<boolean>, limitMs = 120_000): Promise<void> {
  for (let waited = 0; waited < limitMs; waited += 100) {
    if (
      await Promise.resolve()
        .then(ok)
        .catch(() => false)
    )
      return
    await new Promise((done) => setTimeout(done, 100))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** The tests that keep their Host with the stand-in `systemctl`: on macOS `host update` asks launchd instead. */
const systemd = process.platform === 'darwin' && 'Linux: on macOS the Host is kept by launchd, not systemd'

const current = (home: string) => readlinkSync(join(home, 'current'))
const pid = (home: string) => Number(readFileSync(join(home, 'host.pid'), 'utf8'))
const releases = (s: Site) => readdirSync(join(s.home, 'releases')).sort()

/** Points `current` at a release by hand, as an update killed after its switch leaves it. */
function repoint(s: Site, id: string): void {
  rmSync(join(s.home, 'current'))
  symlinkSync(join('releases', id), join(s.home, 'current'))
}

/** A site whose first release is installed. */
async function installed(t: TestContext): Promise<Site> {
  const s = site(t)
  const run = await update(s).done
  assert.equal(run.status, 0, run.stderr)
  return s
}

/** A fake Host of the home started by hand from `current`, or from the checkout `root`; `host.pid` is written only when the stand-in service is to know it. */
async function startHost(s: Site, known: boolean, root = join(s.home, 'current')): Promise<number> {
  const child = spawn(process.execPath, [join(root, 'packages', 'host', 'bin', 'host.ts'), 'serve'], { env: s.env, detached: true, stdio: 'ignore' })
  child.unref()
  if (known) writeFileSync(join(s.home, 'host.pid'), String(child.pid))
  await until('the Host', async () => (await ask(s.home)).ready)
  return child.pid!
}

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
    assert.doesNotMatch(run.stderr, /skills/, 'without a ~/.system there is nothing to link and nothing to say')

    const release = join(s.home, 'releases', s.first)
    assert.equal(current(s.home), `releases/${s.first}`, 'current is a relative symlink')
    const installs = readFileSync(join(s.home, 'corepack.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.deepEqual(installs, [{ cwd: release, args: ['pnpm', 'install', '--frozen-lockfile', '--prod'] }])
    assert.ok(statSync(join(s.home, 'bin', 'system')).mode & 0o100, 'the launcher is executable')
    assert.match(
      readFileSync(join(s.home, 'bin', 'system'), 'utf8'),
      new RegExp(`# Fixture release ${readFileSync(join(release, 'version'), 'utf8')}\n`),
      'the launcher text comes from the installed release',
    )

    const system = (...args: string[]) => {
      const command = spawnSync(join(s.home, 'bin', 'system'), args, { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 60_000 })
      assert.equal(command.status, 0, command.stderr)
      return JSON.parse(command.stdout)
    }
    assert.deepEqual(system('release-cli', 'help'), { bin: 'cli', args: ['help'], root: `${release}/packages/cli/bin/../../..`, home: s.home })

    // A release whose module gives no launcher text gets that of the updater.
    for (const marker of ['empty-launcher', 'throwing-launcher']) {
      const without = commit(s.origin, marker)
      const fallback = await update(s).done
      assert.equal(fallback.status, 0, fallback.stderr)
      assert.equal(current(s.home), `releases/${without}`)
      assert.equal(readFileSync(join(s.home, 'bin', 'system'), 'utf8'), launcherText(s.home, process.execPath), marker)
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

  /** A commit on the origin's `main` whose fake release has these skills in `packages/mcp/skills`, and what this repository keeps in `.agents`. */
  function commitSkills(s: Site, skills: string[]): void {
    commit(s.origin)
    const files = [
      ...skills.map((name) => `packages/mcp/skills/${name}/SKILL.md`),
      ...['test', 'verify', 'development'].map((name) => `.agents/skills/${name}/SKILL.md`),
      '.agents/shared/AGENTS.md',
    ]
    for (const [path, text] of [
      ...files.map((path) => [path, path]),
      ['packages/mcp/skills/README.md', 'no skill'],
      ['packages/work/workflows/development.yml', readFileSync(resolve(import.meta.dirname, '../../work/workflows/development.yml'), 'utf8')],
    ] as [string, string][]) {
      mkdirSync(dirname(join(s.origin, path)), { recursive: true })
      writeFileSync(join(s.origin, path), text)
    }
    git(s.origin, 'add', '--all')
    git(s.origin, 'commit', '--quiet', '-m', 'skills')
  }

  /** Every entry of the directories an update links in, but for a directory of skills itself, with what it is: the target of a link, the text of a file, or a directory. */
  function linked(dir: string): Record<string, string> {
    const places = ['.agents', '.agents/skills', '.claude/rules', '.claude/skills', '.codex', '.gemini/config', '.gemini/config/skills'].filter((place) =>
      statSync(join(dir, place), { throwIfNoEntry: false })?.isDirectory(),
    )
    return Object.fromEntries(
      places
        .flatMap((place) =>
          readdirSync(join(dir, place), { withFileTypes: true }).map((entry) => {
            const path = join(place, entry.name)
            return [path, entry.isSymbolicLink() ? readlinkSync(join(dir, path)) : entry.isDirectory() ? 'directory' : readFileSync(join(dir, path), 'utf8')]
          }),
        )
        .filter(([path]) => !['.agents/skills', '.gemini/config/skills'].includes(path!)),
    )
  }

  const SOURCES: Record<string, string> = {
    system: 'packages/mcp/skills/system',
    intent: 'packages/mcp/skills/intent',
    test: '.agents/skills/test',
    verify: '.agents/skills/verify',
  }
  /** The links an update makes in these directories of skills, and those of the common instructions in these others. */
  const links = (s: Site, places: string[], common: string[], names = Object.keys(SOURCES)) =>
    Object.fromEntries([
      ...common.map((place) => [`${place}/AGENTS.md`, join(s.home, 'current/.agents/shared/AGENTS.md')]),
      ...places.flatMap((place) => names.map((name) => [`${place}/${name}`, join(s.home, 'current', SOURCES[name]!)])),
    ])

  test('an update links each common skill and the common instructions in the home directory, for the clients that are there, removes the link of a skill the release lacks, names what stands in the place of one, and changes nothing for a home other than ~/.system', async (t) => {
    const s = site(t, '.system')
    commitSkills(s, ['system', 'intent'])
    const run = async (at = s) => {
      const done = await update(at).done
      assert.equal(done.status, 0, done.stderr)
      return done.stderr
    }
    const other = { ...s, env: { ...s.env, SYSTEM_HOME: join(s.dir, 'other') } }
    mkdirSync(join(s.dir, 'other'))
    git(s.dir, 'clone', '--quiet', s.origin, join(s.dir, 'other/source'))
    await run(other)
    assert.equal(existsSync(join(s.dir, '.agents')), false, 'a home other than ~/.system')
    // Of Antigravity only its other directory is there.
    mkdirSync(join(s.dir, '.gemini'))
    await run()
    assert.deepEqual(linked(s.dir), links(s, ['.agents/skills'], ['.agents']), 'without the other clients')
    assert.deepEqual([existsSync(join(s.dir, '.claude')), existsSync(join(s.dir, '.codex')), readdirSync(join(s.dir, '.gemini'))], [false, false, []])

    for (const client of ['.claude/skills', '.codex', '.gemini/config']) mkdirSync(join(s.dir, client), { recursive: true })
    const mine = { '.claude/skills/intent': 'mine', '.claude/skills/own': '/nowhere/intent' }
    writeFileSync(join(s.dir, '.claude/skills/intent'), 'mine')
    symlinkSync('/nowhere/intent', join(s.dir, '.claude/skills/own'))
    const places = ['.agents/skills', '.claude/skills', '.gemini/config/skills']
    const common = ['.agents', '.claude/rules', '.codex', '.gemini/config']
    const said = await run()
    const all = links(s, places, common)
    assert.deepEqual(linked(s.dir), { ...all, ...mine })
    for (const [path, target] of Object.entries<string>(all).filter(([path]) => !(path in mine))) {
      const file = path.endsWith('.md') ? '' : 'SKILL.md'
      assert.equal(readFileSync(join(s.dir, path, file), 'utf8'), join(target.slice(join(s.home, 'current/').length), file), path)
    }
    assert.deepEqual(
      said
        .split('\n')
        .filter((line) => /skills|AGENTS/.test(line))
        .map((line) => line.split(' ')[2]),
      [join(s.dir, '.claude/skills/intent')],
      'what is no link of the update is named, and a link that is right is not',
    )

    // The operator's own instructions stay, and are named.
    rmSync(join(s.dir, '.codex/AGENTS.md'))
    writeFileSync(join(s.dir, '.codex/AGENTS.md'), 'my rules')
    // A release without `intent`; and one place that cannot be written does not keep the others from their links.
    commitSkills(s, ['system'])
    rmSync(join(s.dir, '.agents/skills'), { recursive: true })
    writeFileSync(join(s.dir, '.agents/skills'), 'a file')
    const failed = await run()
    assert.equal(failed.split('\n').filter((line) => line.includes('.agents/skills')).length, 1, failed)
    assert.ok(failed.includes(`${join(s.dir, '.codex/AGENTS.md')} is not the link to `), failed)
    const own = { ...mine, '.codex/AGENTS.md': 'my rules' }
    assert.deepEqual(linked(s.dir), { ...links(s, places.slice(1), common, ['system', 'test', 'verify']), ...own })

    // A release without the common instructions.
    git(s.origin, 'rm', '--quiet', '.agents/shared/AGENTS.md')
    git(s.origin, 'commit', '--quiet', '-m', 'none')
    await run()
    assert.deepEqual(linked(s.dir), { ...links(s, places.slice(1), [], ['system', 'test', 'verify']), ...own })
  })

  test('an update waits for the running Works, then restarts the Host on the new release, also one that went away and came back meanwhile, and fails when it stays away; older releases are pruned, and --to goes back, also with a Work unfinished while the Host is stopped, and is followed by an update forward', {
    timeout: 300_000,
    skip: systemd,
  }, async (t) => {
    const s = await installed(t)
    const root = (commitId: string) => join(s.home, 'releases', commitId)
    let serving = await startHost(s, true)
    writeFileSync(join(s.home, 'running'), '1')
    const second = commit(s.origin)
    const waiting = async (pause: number) => {
      const run = update(quick(s, pause))
      await until('the update to wait', () => run.stderr().includes('waiting for 1 running Work'))
      assert.equal(current(s.home), `releases/${s.first}`, 'current is not switched while waiting')
      return run
    }

    // Which process the unit runs is asked again after the wait: by then it is another one, so nothing is restarted.
    // With the environment of the site, so that the clean-up of the site ends it.
    const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { env: s.env, stdio: 'ignore' })
    const replaced = await waiting(100)
    writeFileSync(join(s.home, 'host.pid'), String(other.pid))
    writeFileSync(join(s.home, 'running'), '0')
    const beside = await replaced.done
    assert.deepEqual(JSON.parse(beside.stdout), { release: second, previous: s.first, restarted: false }, beside.stderr)
    assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
    writeFileSync(join(s.home, 'host.pid'), String(serving))
    writeFileSync(join(s.home, 'running'), '1')
    repoint(s, s.first)

    // A Host that falls silent during the wait fails the update before it switches.
    const silenced = await waiting(100)
    writeFileSync(join(s.home, 'silent'), '99')
    const unanswered = await silenced.done
    assert.equal(unanswered.status, 1, unanswered.stderr)
    assert.match(unanswered.stderr, /listens and does not answer/)
    assert.equal(current(s.home), `releases/${s.first}`)
    rmSync(join(s.home, 'silent'))

    const left = await waiting(5)
    const rival = await update(s).done
    assert.equal(rival.status, 3, rival.stderr)
    assert.match(rival.stderr, /already running/)
    process.kill(serving, 'SIGKILL')
    const away = await left.done
    assert.equal(away.status, 1, away.stderr)
    assert.match(away.stderr, /stopped answering[^\n]*\n.*no Host has answered.*nothing was changed/)
    assert.equal(current(s.home), `releases/${s.first}`)

    serving = await startHost(s, true)
    const afterwards = await waiting(1000)
    process.kill(serving, 'SIGKILL')
    await Promise.race([afterwards.done, until('the update to miss the Host', () => afterwards.stderr().includes('stopped answering'))])
    serving = await startHost(s, true)
    // One status the Host leaves unanswered does not end the wait.
    writeFileSync(join(s.home, 'silent'), '1')
    writeFileSync(join(s.home, 'running'), '0')
    const done = await afterwards.done
    assert.equal(done.status, 0, done.stderr)
    assert.deepEqual(JSON.parse(done.stdout), { release: second, previous: s.first, restarted: true })
    assert.equal((await ask(s.home)).root, root(second), 'the Host answers from the new release')
    assert.notEqual(pid(s.home), serving)

    // Back with the Host stopped, so nothing waits for its unfinished Work; once a Host answers again, the way forward does.
    writeFileSync(join(s.home, 'running'), '1')
    process.kill(pid(s.home), 'SIGKILL')
    const wayBack = await update(s, '--to', s.first).done
    assert.equal(wayBack.status, 0, wayBack.stderr)
    assert.deepEqual(JSON.parse(wayBack.stdout), { release: s.first, previous: second, restarted: false })
    assert.equal(current(s.home), `releases/${s.first}`, 'back on the first release')
    await startHost(s, true)
    const forward = await waiting(100)
    writeFileSync(join(s.home, 'running'), '0')
    const arrived = await forward.done
    assert.deepEqual(JSON.parse(arrived.stdout), { release: second, previous: s.first, restarted: true }, arrived.stderr)
    assert.equal((await ask(s.home)).root, root(second), 'the Host answers from the second release again')

    const third = commit(s.origin)
    // A step that takes `current` away, even for a moment, fails.
    const watch = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { lstatSync } = fs
for (const call of ['rmSync', 'unlinkSync', 'renameSync']) {
  const real = fs[call]
  fs[call] = (...args) => {
    real(...args)
    lstatSync(${JSON.stringify(join(s.home, 'current'))})
  }
}
syncBuiltinESMExports()`
    const both = [second, third].sort()
    /** Points `current` at `third` by hand, while the Host runs `second`. */
    const apart = () => repoint(s, third)
    for (const [what, args, target, previous, restarted, before] of [
      ['the first release is gone, the second is kept', [], third, second, true],
      ['back', ['--to', second], second, third, true],
      ['forward again', [], third, second, true],
      ['back again', ['--to', second], second, third, true],
      ['the Host runs the target: the other release is the previous one', ['--to', second], second, third, false, apart],
      ['which release was before is not known, so none is removed', ['--to', second], second, null, false],
    ] as [string, string[], string, string | null, boolean, (() => void)?][]) {
      before?.()
      const run = await update(hooked(s, watch), ...args).done
      assert.equal(run.status, 0, `${what}: ${run.stderr}`)
      assert.deepEqual(JSON.parse(run.stdout), { release: target, previous, restarted }, what)
      assert.deepEqual([current(s.home), (await ask(s.home)).root, releases(s)], [`releases/${target}`, root(target), both], what)
    }

    // Killed after its restart onto a release that never listens, then run again.
    const servingPid = pid(s.home)
    const hangs = commit(s.origin, 'hang-serve')
    const killed = update(s)
    await until('the restart', () => pid(s.home) !== servingPid)
    killed.child.kill('SIGKILL')
    await killed.done
    const resumed = await update(s).done
    assert.deepEqual(JSON.parse(resumed.stdout), { release: hangs, previous: null, restarted: false }, resumed.stderr)
    assert.deepEqual(releases(s), [second, third, hangs].sort(), 'the release the Host ran before the kill is kept')
    assert.match(resumed.stderr, /no Host answers/)
  })

  test('a branch is the one of the origin, not the one the clone was made with; a commit, a tag and origin/<branch> are themselves, and an empty rev is refused; with the origin gone an update goes on to a full commit that source/ holds whole and says so, and to any other rev it switches to no release and gives the words of git', {
    timeout: 300_000,
  }, async (t) => {
    const s = site(t)
    const empty = await update(s, '--to', '').done
    assert.equal(empty.status, 2, `an empty rev: ${empty.stderr}`)
    assert.match(empty.stderr, /^usage: /, 'an empty rev is refused with the usage')
    assert.deepEqual(readdirSync(s.home), ['source'], 'nothing was changed')

    git(s.origin, 'tag', 'v1')
    git(s.origin, 'tag', 'dev')
    const second = commit(s.origin)
    // A tag of the same name, on the first commit, does not hide the branch.
    git(s.origin, 'branch', 'dev')
    const uninstalled = commit(s.origin)
    const third = commit(s.origin)
    for (const [rev, target] of [
      ['main', third],
      ['v1', s.first],
      ['dev', second],
      ['origin/dev', second],
      [third.slice(0, 12), third],
    ] as const) {
      const run = await update(s, '--to', rev).done
      assert.equal(run.status, 0, `${rev}: ${run.stderr}`)
      assert.equal(JSON.parse(run.stdout).release, target, rev)
    }

    rmSync(s.origin, { recursive: true })
    const held = releases(s)
    const gone = await update(s, '--to', 'main').done
    assert.equal(gone.status, 1, gone.stderr)
    assert.match(gone.stderr, /^host update: git fetch in [^]*does not appear to be a git repository[^]*; no release was switched to$/m)
    assert.deepEqual([current(s.home), releases(s)], [`releases/${third}`, held], 'no release was switched to, added or removed')
    const back = await update(s, '--to', uninstalled).done
    assert.equal(back.status, 0, `a full commit that source/ holds: ${back.stderr}`)
    assert.equal(JSON.parse(back.stdout).release, uninstalled, 'the report names the full commit')
    assert.match(
      back.stderr,
      new RegExp(`^host update: git fetch in [^]*does not appear to be a git repository[^]*; going on without it: .*source holds ${uninstalled}`, 'm'),
      `it says that it goes on without the origin: ${back.stderr}`,
    )
    assert.equal(current(s.home), `releases/${uninstalled}`, 'a full commit that source/ holds whole is switched to')

    const tree = git(join(s.home, 'source'), 'rev-parse', `${second}^{tree}`)
    rmSync(join(s.home, 'source', '.git', 'objects', tree.slice(0, 2), tree.slice(2)))
    const broken = await update(s, '--to', second).done
    assert.equal(broken.status, 1, `a commit held in part: ${broken.stderr}`)
    assert.match(broken.stderr, /^host update: git (worktree|reset) in [^]*; no release was switched to$/m, `a commit held in part: ${broken.stderr}`)
    assert.doesNotMatch(broken.stderr, /^ +at /m, 'a commit held in part: no stack')
    assert.equal(current(s.home), `releases/${uninstalled}`, 'a commit that source/ holds in part is not switched to')
  })

  test('a remote that accepts and stays silent ends the fetch and the clone at their limits, each named before it starts, and a clone that was ended leaves no source/', {
    timeout: 300_000,
  }, async (t) => {
    const s = site(t)
    // git that is killed at its limit leaves the program that asks the remote, which ends when its connection does.
    const open = new Set<Socket>()
    const silent = createServer((socket) => void open.add(socket.on('error', () => {}).resume()))
    await new Promise<void>((listening) => silent.listen(0, '127.0.0.1', listening))
    t.after(() => {
      silent.close()
      for (const socket of open) socket.destroy()
    })
    const url = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/system`
    git(join(s.home, 'source'), 'remote', 'set-url', 'origin', url)
    const [root, fresh] = [join(s.home, '..', 'code'), join(s.home, '..', 'fresh')]
    git(s.home, 'init', '--quiet', root)
    git(root, 'remote', 'add', 'origin', url)
    mkdirSync(fresh, { mode: 0o700 })
    // Each has the short limit in its own update: one that took the other's would not end in the time of the test.
    const [fetched, cloned] = await Promise.all([
      launchdUpdate(s, { limits: { fetchMs: 3000, cloneMs: 600_000 } }),
      launchdUpdate({ ...s, home: fresh }, { root, limits: { fetchMs: 600_000, cloneMs: 3000 } }),
    ])
    assert.deepEqual([fetched.status, cloned.status], [1, 1])
    assert.match(fetched.stderr, /^host update: fetching [^\n]* 3 s[^]*git fetch in .* failed: it took longer than 3 s; no release was switched to$/m)
    assert.match(cloned.stderr, /^host update: cloning [^\n]* 3 s[^]*git clone in .* failed: it took longer than 3 s; nothing was changed$/m)
    assert.deepEqual(
      readdirSync(fresh).filter((name) => !name.endsWith('.lock')),
      [],
    )
  })

  /** The directories of boot trials in `dir`, a Host home or a temporary directory. */
  const trials = (dir: string) =>
    readdirSync(dir)
      .filter((name) => name.startsWith('system-trial-'))
      .sort()

  test('an update that is ended during its boot trial leaves no copy of the settings, and the next one removes what a killed update left but nothing in use', {
    timeout: 300_000,
  }, async (t) => {
    const s = site(t)
    const { home, tmp } = s
    writeFileSync(join(home, '.credentials.yaml'), 'a login')
    assert.equal((await update(s).done).status, 0)
    const other = site(t)
    other.env.TMPDIR = tmp
    commit(s.origin, 'hang-check')

    /** An update whose trial has begun: its directory, and the process that boots there. */
    const begun = async () => {
      const before = trials(home)
      const run = update(s)
      let name = ''
      let pids: number[] = []
      await until('the trial', () => {
        name = trials(home).find((name) => !before.includes(name))!
        pids = readFileSync(join(home, name, 'check.pid'), 'utf8')
          .split(' ')
          .map(Number)
        return pids.length === 2
      })
      t.after(() => {
        try {
          process.kill(pids[1]!, 'SIGKILL')
        } catch {}
      })
      return { ...run, name, check: pids[0]!, sleeper: pids[1]! }
    }
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      const run = await begun()
      run.child.kill(signal)
      await run.done
      assert.equal(run.child.signalCode, signal, run.stderr())
      assert.equal(lives(run.check), false, `${signal}: the trial has ended too`)
      assert.ok(lives(run.sleeper), `${signal}: what the trial left behind is not waited for`)
      assert.deepEqual(trials(home), [], signal)
      assert.equal(current(s.home), `releases/${s.first}`, `${signal}: current is not switched`)
    }

    const killed = await begun()
    killed.child.kill('SIGKILL')
    await killed.done
    await until('the killed trial to end', () => !lives(killed.check))
    assert.deepEqual(trials(home), [killed.name])
    // A killed update can leave its boot running: only the lock of that Host is on the trial.
    const left = mkdtempSync(join(home, 'system-trial-'))
    const boot = await acquireLock(left, 'Host')
    const running = await begun()
    assert.deepEqual(trials(home), [left.slice(home.length + 1), running.name].sort(), 'the next update removed the one nobody uses, and only that')
    await boot.release()
    assert.ok(existsSync(join(home, running.name, '.credentials.yaml')), 'the trial has its files')
    assert.deepEqual(readdirSync(tmp), [], 'and none of them is outside the home')

    // An older release makes its trials in the temporary directory. Beside one that was left: that of a running update, one a
    // Host boots in, one that cannot be removed, and other names.
    writeFileSync(join(mkdtempSync(join(tmp, 'system-trial-')), '.credentials.yaml'), 'a login')
    const booting = mkdtempSync(join(tmp, 'system-trial-'))
    const updating = mkdtempSync(join(tmp, 'system-trial-'))
    const locks = [await acquireLock(booting, 'Host'), await acquireLock(updating, 'Host update')]
    mkdirSync(join(tmp, 'system-trial-notes-of-mine'))
    mkdirSync(join(tmp, 'elsewhere'))
    symlinkSync(join(tmp, 'elsewhere'), join(tmp, 'system-trial-linked'))
    const stuck = join(tmp, 'system-trial-stuck1', 'closed')
    mkdirSync(stuck, { recursive: true })
    writeFileSync(join(stuck, 'file'), '')
    chmodSync(stuck, 0o500)
    const kept = [
      updating.slice(tmp.length + 1),
      booting.slice(tmp.length + 1),
      'system-trial-notes-of-mine',
      'system-trial-linked',
      'system-trial-stuck1',
    ].sort()
    // As another user the update removes nothing.
    const all = trials(tmp)
    const stranger = await update(hooked(other, 'process.getuid = () => -1')).done
    assert.equal(stranger.status, 0, stranger.stderr)
    assert.deepEqual(trials(tmp), all)
    assert.equal(all.length, kept.length + 1)
    const beside = await update(other).done
    chmodSync(stuck, 0o700)
    rmSync(join(stuck, '..'), { recursive: true, force: true })
    assert.equal(beside.status, 0, beside.stderr)
    assert.match(beside.stderr, /could not remove .*system-trial-stuck1/)
    assert.deepEqual([...trials(tmp), 'system-trial-stuck1'].sort(), kept)
    for (const lock of locks) await lock.release()
    running.child.kill('SIGTERM')
    await running.done
  })

  test('an update that fails before its switch changes nothing: a silent Host, an install that fails, a release that does not boot or refuses the settings, a systemd that cannot be asked; one whose release does not serve, or whose unit starts another, goes back to the release the Host ran, not the one current names', {
    timeout: 300_000,
    skip: systemd,
  }, async (t) => {
    const s = await installed(t)
    const before = await startHost(s, true)
    const root = async () => (await ask(s.home)).root
    const log = join(s.home, 'systemctl.log')
    const there = [s.first]
    // A marker of the release, or a file in the home with its text. `no-bus` is the last: no other gets as far as asking systemd.
    const early: { marker?: string; file?: string; text?: string; said: RegExp[] }[] = [
      { file: 'silent', text: '99', said: [/listens and does not answer/] },
      { marker: 'fail-check', said: [/does not boot/] },
      { marker: 'fail-install', said: [/the install in .* failed \(exit 1\)/] },
      { file: 'cordis.patch.yml', text: '# refused-setting\n', said: [/does not boot.*refuses the settings/] },
      { marker: 'unmounted-check', said: [/does not boot.*row-down/] },
      { file: 'no-bus', text: '', said: [/system-host/, /Failed to connect to bus: No such file or directory/, /XDG_RUNTIME_DIR/] },
    ]
    for (const { marker, file, text, said } of early) {
      const name = marker ?? file!
      there.push(commit(s.origin, ...(marker ? [marker] : [])))
      if (file) writeFileSync(join(s.home, file), text!)
      const run = await update(quick(s)).done
      if (file) rmSync(join(s.home, file))
      assert.equal(run.status, 1, `${name}: ${run.stderr}`)
      for (const words of said) assert.match(run.stderr, words, `${name}: ${run.stderr}`)
      assert.doesNotMatch(run.stderr, /row-up|private-/, `${name}: only the row that is down is named, and nothing of the settings`)
      assert.equal(current(s.home), `releases/${s.first}`, `${name}: current is not switched`)
      assert.deepEqual(releases(s), [...there].sort(), `${name}: no release was removed`)
      assert.deepEqual([trials(s.home), readdirSync(s.tmp)], [[], []], `${name}: no trial leaves its directory`)
      assert.equal(existsSync(log), name === 'no-bus', `${name}: was systemd asked`)
      assert.equal((await ask(s.home)).pid, before, `${name}: the Host was not restarted`)
    }
    assert.doesNotMatch(readFileSync(log, 'utf8'), /restart/, 'no-bus: systemd was asked for no restart')

    const broken = commit(s.origin, 'fail-serve')
    let began = Date.now()
    const failed = await update(s).done
    assert.ok(Date.now() - began < 60_000, 'a release that exits at start is given up on at once, not after the five minutes')
    assert.equal(failed.status, 1, `fail-serve: ${failed.stderr}`)
    assert.match(failed.stderr, new RegExp(`${broken}.*${s.first}.*current names ${s.first}.*answers`), `fail-serve: ${failed.stderr}`)
    assert.equal(current(s.home), `releases/${s.first}`, 'back from a release that does not serve')
    assert.equal(await root(), join(s.home, 'releases', s.first), 'the Host answers from the previous release')

    // The unit starts another release than `current`.
    writeFileSync(join(s.home, 'start-root'), join(s.home, 'releases', s.first))
    const second = commit(s.origin)
    began = Date.now()
    const elsewhere = await update(s).done
    assert.ok(Date.now() - began < 60_000, 'the wait for a Host from another root is cut short')
    assert.equal(elsewhere.status, 1, `start-root: ${elsewhere.stderr}`)
    assert.equal(current(s.home), `releases/${s.first}`, 'back from a release the unit does not start')
    assert.equal(await root(), join(s.home, 'releases', s.first), 'the Host answers from the release the unit starts')
    rmSync(join(s.home, 'start-root'))

    // The Host runs `second`; an update killed between its switch and its restart left current naming `first`.
    const good = await update(s).done
    assert.deepEqual(JSON.parse(good.stdout), { release: second, previous: s.first, restarted: true }, `a release that serves: ${good.stderr}`)
    repoint(s, s.first)
    commit(s.origin, 'fail-serve')
    const back = await update(s).done
    assert.equal(back.status, 1, `fail-serve while current names another release: ${back.stderr}`)
    assert.equal(current(s.home), `releases/${second}`, 'back to the release the Host ran, not the one current named')
    assert.equal(await root(), join(s.home, 'releases', second), 'the Host answers from the release it ran before that update')
    assert.ok(releases(s).includes(second), 'the release the Host runs was not pruned')

    // The Host of the release already installed is not ready, and the restart fails.
    for (const file of ['not-ready', 'no-restart']) writeFileSync(join(s.home, file), '')
    const stays = await update(s, '--to', second).done
    assert.equal(stays.status, 1, `no-restart: ${stays.stderr}`)
    assert.equal(current(s.home), `releases/${second}`, 'there is no other release to go back to')
    assert.match(
      stays.stderr,
      new RegExp(`the Host did not come up on ${second}; current names ${second} and the Host answers, not ready, on it`),
      `no-restart: ${stays.stderr}`,
    )
  })

  test('a release directory that is not what its commit holds is replaced, unless current names it', { timeout: 300_000 }, async (t) => {
    const s = site(t)
    const [second, third] = [commit(s.origin), commit(s.origin)]
    const dir = (id: string) => join(s.home, 'releases', id)
    const source = join(s.home, 'source')
    const clone = join(s.dir, 'clone')
    git(s.home, 'clone', '--quiet', s.origin, clone)
    const worktree = (of: string, id: string, at: string) => {
      git(source, 'worktree', 'remove', '--force', '--force', dir(id))
      git(of, 'worktree', 'add', '--quiet', '--detach', dir(id), at)
    }
    // Two releases in turn, so that `current` names the other one each time.
    for (const [was, id, make] of [
      ['not a worktree at all', second, () => mkdirSync(dir(second), { recursive: true })],
      ['no directory', third, () => {}],
      ['a tracked file changed', second, () => writeFileSync(join(dir(second), 'version'), 'changed')],
      ['a worktree at another commit', third, () => worktree(source, third, s.first)],
      ['a worktree of another clone', second, () => worktree(clone, second, second)],
      ['deleted by hand, its registration left in source/', third, () => rmSync(dir(third), { recursive: true })],
    ] as const) {
      make()
      const run = await update(s, '--to', id).done
      assert.equal(run.status, 0, `${was}: ${run.stderr}`)
      assert.deepEqual([git(dir(id), 'rev-parse', 'HEAD'), git(dir(id), 'status', '--porcelain', '--untracked-files=no')], [id, ''], was)
      assert.equal(realpathSync(git(dir(id), 'rev-parse', '--path-format=absolute', '--git-common-dir')), realpathSync(join(source, '.git')), was)
    }

    writeFileSync(join(dir(third), 'version'), 'changed')
    const refused = await update(s, '--to', third).done
    assert.equal(refused.status, 1, `the release current names was changed: ${refused.stderr}`)
    assert.ok(refused.stderr.includes(third), 'the reason names the release')
    assert.equal(readFileSync(join(dir(third), 'version'), 'utf8'), 'changed', 'the directory current names is left as it is')
    assert.equal(current(s.home), `releases/${third}`, 'current still names it')
  })

  test('a Host the unit does not run is not restarted, whether or not it reports its root and pid; one that is not ready, names no root or runs from a checkout has no release removed', {
    timeout: 300_000,
    skip: systemd,
  }, async (t) => {
    const s = await installed(t)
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

    // What a Host that is not ready, or that predates `root` and `pid`, runs from does not show that its release works.
    let previous = second
    const all = [s.first, second]
    for (const fault of ['not-ready', 'legacy']) {
      writeFileSync(join(s.home, fault), '')
      const next = commit(s.origin)
      const beside = await update(s).done
      assert.deepEqual(
        JSON.parse(beside.stdout),
        { release: next, previous: fault === 'legacy' ? previous : s.first, restarted: false },
        `${fault}: ${beside.stderr}`,
      )
      all.push((previous = next))
      assert.deepEqual(releases(s), [...all].sort(), `${fault}: no release was removed`)
      rmSync(join(s.home, fault))
    }

    process.kill(hostPid)
    await until('the end of the Host', () =>
      ask(s.home).then(
        () => false,
        () => true,
      ),
    )
    await startHost(s, false, join(s.home, 'source'))
    all.push(commit(s.origin))
    const checkout = await update(s).done
    assert.match(checkout.stderr, /runs from the checkout/)
    assert.deepEqual(releases(s), [...all].sort(), 'a Host in a checkout has no release removed')
    assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
  })

  /**
   * `update` as macOS runs it, on any system: the platform, the limits of the fetch and the clone, and a clock forty times as
   * fast, for its sleeps and for the time its asks take, are what it is given, so the five minutes it waits for a Host pass in
   * seconds. While `current` names a release that never comes up the clock is four hundred times as fast; one that answers with
   * an error must listen first, which its own file `erred` says: the socket can be one that a killed Host left.
   * A release that can come up keeps the time to do so. The commands are the stand-ins on PATH.
   */
  function launchdUpdate(
    s: Site,
    { root = resolve(import.meta.dirname, '..', '..', '..'), limits }: { root?: string; limits?: UpdateInput['limits'] } = {},
  ): Promise<Run> {
    const script = `import { existsSync } from 'node:fs'
import { update } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '..', 'src', 'release.ts')).href)}
const [home, root, limits] = process.argv.slice(1)
const holds = (marker) => existsSync(home + '/current/' + marker)
const rate = () => holds('hang-serve') || holds('fail-serve') || holds('erred') ? 400 : 40
const sleep = (ms) => new Promise((done) => setTimeout(done, ms / rate()))
const now = performance.now.bind(performance)
let [seen, clock] = [now(), 0]
performance.now = () => {
  const at = now()
  clock += (at - seen) * rate()
  seen = at
  return clock
}
try { console.log(JSON.stringify(await update({ home, root, platform: 'darwin', sleep, limits: JSON.parse(limits) }))) } catch (error) { console.error(error.message); process.exitCode = 1 }`
    return node(s, '--input-type=module', '-e', script, s.home, root, JSON.stringify(limits ?? null)).done
  }

  /** Make the stand-in `launchctl` fail the prints these patterns name (`<switch>.<n>`), counted from here. */
  function silence(s: Site, patterns: string): void {
    writeFileSync(join(s.home, 'silent-prints'), patterns)
    rmSync(join(s.home, 'prints'), { force: true })
  }

  /** Whether a release with `error-serve` was asked, and so gave its error. */
  function wasAsked(s: Site, id: string): boolean {
    const erred = join(s.home, 'releases', id, 'erred')
    return existsSync(erred) && readFileSync(erred, 'utf8') !== ''
  }

  const launchctlCalls = (home: string) => [...new Set(readFileSync(join(home, 'launchctl.log'), 'utf8').trim().split('\n'))]

  test('under launchd an update ends the Host for launchd to start the new release, and goes back when that does not come up; one print that fails at either restart is asked again', {
    timeout: 300_000,
  }, async (t) => {
    const s = await installed(t)
    const before = await startHost(s, true)
    const second = commit(s.origin)
    silence(s, '1.1')
    const run = await launchdUpdate(s)
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(JSON.parse(run.stdout), { release: second, previous: s.first, restarted: true }, 'the report of a release that comes up')
    const status = await ask(s.home)
    assert.equal(status.root, join(s.home, 'releases', second), 'the Host answers from the new release')
    assert.notEqual(status.pid, before, 'the Host before was ended')

    silence(s, '2.1')
    for (const marker of ['hang-serve', 'fail-serve', 'error-serve']) {
      const down = commit(s.origin, marker)
      const failed = await launchdUpdate(s)
      assert.equal(failed.status, 1, `${marker}: ${failed.stderr}`)
      assert.match(
        failed.stderr,
        new RegExp(`did not come up on ${down}; the update is back on ${second}, and current names ${second} and the Host answers on it`),
        `${marker}: ${failed.stderr}`,
      )
      assert.equal(current(s.home), `releases/${second}`, marker)
      assert.equal((await ask(s.home)).root, join(s.home, 'releases', second), `${marker}: that release was ended, and the Host answers from the one before`)
      if (marker === 'error-serve') assert.ok(wasAsked(s, down), `${marker}: the release was asked, and answered with the error`)
    }

    assert.deepEqual(launchctlCalls(s.home), ['print system/system-host'], 'nothing that needs root was asked')
    assert.equal(existsSync(join(s.home, 'systemctl.log')), false, 'systemd was not asked')
  })

  test('an update that launchd gives no pid line says what launchctl said, and that the Host still answers on the release before; one that could not restart the Host going back names the release that answers', {
    timeout: 300_000,
  }, async (t) => {
    const s = await installed(t)
    const hostPid = await startHost(s, true)
    const target = commit(s.origin)
    const faults = [
      ['silent-prints', '*', /launchctl said: Could not find service "system-host"/],
      ['no-pid', '', /launchctl said: it printed no pid line: .*state = not running/s],
    ] as const
    for (const [fault, text, said] of faults) {
      writeFileSync(join(s.home, fault), text)
      const run = await launchdUpdate(s)
      assert.equal(run.status, 1, `${fault}: ${run.stderr}`)
      assert.match(run.stderr, said, `${fault}: ${run.stderr}`)
      assert.match(run.stderr, /nothing was changed/, `${fault}: ${run.stderr}`)
      assert.doesNotMatch(run.stderr, /could not be asked/, `${fault}: launchctl may have answered`)
      assert.equal(current(s.home), `releases/${s.first}`, `${fault}: current is not switched`)
      assert.equal((await ask(s.home)).pid, hostPid, `${fault}: the Host was not ended`)
      rmSync(join(s.home, fault))
    }

    /** An update to `to` whose prints `patterns` fail: its restart is not confirmed, `current` names `names` again, and the Host `answers`. */
    const unconfirmed = async (what: string, patterns: string, to: string, names: string, answers: string) => {
      silence(s, patterns)
      const run = await launchdUpdate(s)
      assert.equal(run.status, 1, `${what}: ${run.stderr}`)
      assert.match(
        run.stderr,
        new RegExp(`could not be confirmed on ${to}; current names ${names} and the Host ${answers}; .*launchctl said: Could not find service "system-host"`),
        `${what}: ${run.stderr}`,
      )
      assert.equal(current(s.home), `releases/${names}`, `${what}: the release current names`)
    }
    const release = (id: string) => join(s.home, 'releases', id)

    const neither = 'no answer from the switch on'
    await unconfirmed(neither, '[12].*', target, s.first, 'answers on it')
    assert.equal((await ask(s.home)).pid, hostPid, `${neither}: neither restart was made, and the same Host still serves`)

    const goingBack = 'no answer only while current names the new release'
    await unconfirmed(goingBack, '1.*', target, s.first, 'answers on it')
    const status = await ask(s.home)
    assert.equal(status.root, release(s.first), `${goingBack}: the Host answers from the release before`)
    assert.notEqual(status.pid, hostPid, `${goingBack}: the restart going back is made`)

    const second = commit(s.origin)
    const good = 'only the first print after the switch is answered, on a good release'
    await unconfirmed(good, '1.[!1] 1.??* 2.*', second, s.first, `answers on ${release(second)}`)
    assert.equal((await ask(s.home)).root, release(second), `${good}: the Host was restarted on it, and stays there`)
  })

  test('the wait for a restarted Host asks again after an error or a reply it cannot read, takes one that is ready after 90 seconds, and its limit counts the time its asks take', async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'system-wait-'))
    let clock = 0
    let asks = 0
    let readyAt = Infinity
    const status = (ready: boolean) => ({ result: { ready, root: '/h/releases/new', pid: 4321, works: { running: 0 } } })
    const replies: (object | string)[] = [
      'not JSON',
      { error: { code: -32601, message: 'unknown' } },
      { error: { code: -32603, message: 'internal' } },
      status(true),
    ]
    const host = createServer((socket) =>
      socket.once('data', () => {
        asks++
        clock += 2000
        const reply = replies.shift() ?? status(clock >= readyAt)
        socket.end(`${typeof reply === 'string' ? reply : JSON.stringify(reply)}\n`)
      }),
    )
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
    const wait = () =>
      ready(
        service,
        home,
        '/h/releases/new',
        async (ms) => void (clock += ms),
        () => clock,
      )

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
    /** What the wait knows when its prints begin with `begins`, go on with `none` and end with `last`; no Host answers in `home`. */
    const waits = async (begins: Print[], last: Print) => {
      let waited = 0
      const service = serviceFor('darwin', {
        capture: async () => prints[waited === 299_500 ? last : (begins[waited / 500] ?? 'none')],
        run: () => assert.fail(),
        signal: () => assert.fail(),
        sleep: () => assert.fail(),
      })
      // A clock that stands still: only the sleeps count towards the limit, so the number of prints is exact.
      const came = await ready(
        service,
        home,
        '/h/releases/new',
        async (ms) => void (waited += ms),
        () => 0,
      )
      assert.equal(waited, 300_000, 'the print at 299.5 s was the last')
      return came
    }
    // What the last print said counts, but for one that names no process after one of this wait named one.
    for (const [begins, last, came] of [
      [['pid'], 'pid', false],
      [['pid', 'fails'], 'none', false],
      [['pid'], 'fails', { unknown: 'E1' }],
      [['fails'], 'none', { unknown: 'it printed no pid line: "state = not running"', unnamed: true }],
    ] as const)
      assert.deepEqual(await waits([...begins], last), came, `${begins}, then ${last}`)
  })

  test('a root under <home>/releases is a release of the home, and a unit from one serves current', () => {
    const home = '/srv/home'
    assert.equal(inRelease(home, `${home}/releases/${'a'.repeat(40)}`), true)
    assert.equal(inRelease(home, '/srv/checkout'), false)
    assert.equal(inRelease(home, `${home}/releases`), false)
    assert.equal(inRelease(home, `${home}/releases-old/x`), false)
    const unit = (root: string) =>
      unitText({ node: '/n/node', launcher: unitLauncher(home, root, '/srv/checkout/packages/host/bin/host.ts'), path: '/usr/bin', home })
    assert.match(unit(`${home}/releases/${'a'.repeat(40)}`), /ExecStart="\/n\/node" "\/srv\/home\/current\/packages\/host\/bin\/host\.ts" serve/)
    assert.match(unit('/srv/checkout'), /"\/srv\/checkout\/packages\/host\/bin\/host\.ts" serve/)
  })
})
