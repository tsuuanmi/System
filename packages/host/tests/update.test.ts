/**
 * `host update` run for real on a scratch home against a scratch origin whose commits are fake releases
 * (`tests/fixtures/release`). `corepack`, `systemctl` and `launchctl` are stand-ins first on PATH; the Hosts the tests start are the
 * fake release's `serve`, which answers `host.status` through the real socket module.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  appendFileSync,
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
import { inRelease, launcherText, notUp, ready, unitLauncher, type UpdateInput } from '../src/release.ts'
import { serviceFor, type Known } from '../src/service.ts'
import { unitText } from '../src/unit.ts'
import { commit, git } from './fixtures/origin.ts'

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

    const fallbacks: { target: string; run: Run; named: string; text: string }[] = []
    for (const marker of ['missing-launcher-module', 'missing-launcher-export', 'throwing-launcher', 'empty-launcher']) {
      const target = commit(s.origin, marker)
      fallbacks.push({ target, run: await update(s).done, named: current(s.home), text: readFileSync(join(s.home, 'bin', 'system'), 'utf8') })
    }
    assert.deepEqual(
      fallbacks.map(({ run }) => run.status),
      [0, 0, 0, 0],
      fallbacks.map(({ run }) => run.stderr).join('\n'),
    )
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

  /** A commit on the origin's `main` whose fake release has these skills in `packages/mcp/skills`, and what this repository keeps in `.agents`. */
  function commitSkills(
    s: Site,
    skills: string[],
    workflow = readFileSync(resolve(import.meta.dirname, '../../work/workflows/development.yml'), 'utf8'),
  ): string {
    commit(s.origin)
    const files = [
      ...skills.map((name) => `packages/mcp/skills/${name}/SKILL.md`),
      ...['test', 'verify', 'development'].map((name) => `.agents/skills/${name}/SKILL.md`),
      '.agents/shared/AGENTS.md',
    ]
    for (const [path, text] of [
      ...files.map((path) => [path, path]),
      ['packages/mcp/skills/README.md', 'no skill'],
      ['packages/work/workflows/development.yml', workflow],
    ] as [string, string][]) {
      mkdirSync(dirname(join(s.origin, path)), { recursive: true })
      writeFileSync(join(s.origin, path), text)
    }
    git(s.origin, 'add', '--all')
    git(s.origin, 'commit', '--quiet', '-m', 'skills')
    return git(s.origin, 'rev-parse', 'HEAD')
  }

  /** Every entry of the directories of skills and `.agents/AGENTS.md`, with what it is: the target of a link, the text of a file, or a directory. */
  function linked(dir: string): Record<string, string> {
    const places = ['.agents', '.agents/skills', '.claude/skills', '.gemini/config/skills'].filter((place) =>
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
        .filter(([path]) => path !== '.agents/skills'),
    )
  }

  const SOURCES: Record<string, string> = {
    system: 'packages/mcp/skills/system',
    intent: 'packages/mcp/skills/intent',
    test: '.agents/skills/test',
    verify: '.agents/skills/verify',
  }
  /** The links an update makes in these directories of skills, and the one of the common instructions. */
  const links = (s: Site, places: string[], names = Object.keys(SOURCES)) =>
    Object.fromEntries([
      ['.agents/AGENTS.md', join(s.home, 'current/.agents/shared/AGENTS.md')],
      ...places.flatMap((place) => names.map((name) => [`${place}/${name}`, join(s.home, 'current', SOURCES[name]!)])),
    ])

  test('an update links each common skill and the common instructions in the home directory, for the clients that are there, removes the link of a skill the release lacks, and one that cannot says so in a line and succeeds', async (t) => {
    const s = site(t, '.system')
    const first = commitSkills(s, ['system', 'intent'])
    const run = async (...args: string[]) => {
      const done = await update(s, ...args).done
      assert.equal(done.status, 0, done.stderr)
      return done.stderr
    }
    // Of Antigravity only its other directory is there.
    mkdirSync(join(s.dir, '.gemini'))
    await run()
    assert.deepEqual(linked(s.dir), links(s, ['.agents/skills']), 'without the other clients')
    assert.deepEqual([existsSync(join(s.dir, '.claude')), readdirSync(join(s.dir, '.gemini'))], [false, []])

    for (const client of ['.claude', '.gemini/config']) mkdirSync(join(s.dir, client), { recursive: true })
    const places = ['.agents/skills', '.claude/skills', '.gemini/config/skills']
    const quiet = await run()
    const all = links(s, places)
    assert.deepEqual(linked(s.dir), all)
    assert.doesNotMatch(quiet, /skills|AGENTS/, 'a link that is right is not named')
    for (const [path, target] of Object.entries<string>(all)) {
      const file = path.endsWith('.md') ? '' : 'SKILL.md'
      assert.equal(readFileSync(join(s.dir, path, file), 'utf8'), join(target.slice(join(s.home, 'current/').length), file), path)
    }

    // Forward to a release without `intent`, and back to the one that has it.
    symlinkSync('/nowhere/intent', join(s.dir, '.claude/skills/mine'))
    symlinkSync('../../.system/current/packages/mcp/skills/gone', join(s.dir, '.claude/skills/gone'))
    const mine = { '.claude/skills/mine': '/nowhere/intent' }
    commitSkills(s, ['system'], 'steps: [{ skills: [test, verify, absent] }, {}]')
    await run()
    assert.deepEqual(linked(s.dir), { ...links(s, places, ['system', 'test', 'verify']), ...mine })
    await run('--to', first)
    assert.deepEqual(linked(s.dir), { ...all, ...mine })

    // The same home directory by another name: its links are right as they are.
    symlinkSync(s.dir, join(s.dir, 'alias'))
    const aliased = await update({ ...s, env: { ...s.env, HOME: join(s.dir, 'alias') } }, '--to', first).done
    assert.deepEqual(linked(s.dir), { ...all, ...mine })
    assert.doesNotMatch(aliased.stderr, /skills|AGENTS/)
    // An earlier release that has none of it.
    const bare = await run('--to', s.first)
    assert.deepEqual(linked(s.dir), mine)
    assert.doesNotMatch(bare, /skills|AGENTS/)

    // One place that cannot be written does not keep the others from their links.
    for (const place of places.slice(0, 2)) rmSync(join(s.dir, place), { recursive: true })
    writeFileSync(join(s.dir, '.agents/skills'), 'a file')
    const failed = await run()
    assert.equal(failed.split('\n').filter((line) => line.includes('.agents/skills')).length, 1, failed)
    assert.deepEqual(linked(s.dir), links(s, places.slice(1), ['system', 'test', 'verify']))
    commitSkills(s, ['system'], 'steps: [\n  {')
    const unread = await run()
    assert.match(unread, /^host update: could not [^\n]*skills[^\n]*$/m)
    assert.doesNotMatch(unread, /^(?!host update: )./m, 'one line each')
  })

  test('what stands where a link to a skill belongs stays as it is and is named by the update, and an update of a home other than ~/.system changes nothing in the home directory', async (t) => {
    const s = site(t, '.system')
    commitSkills(s, ['system', 'intent'])
    mkdirSync(join(s.dir, '.agents/skills/system'), { recursive: true })
    mkdirSync(join(s.dir, '.claude/skills'), { recursive: true })
    writeFileSync(join(s.dir, '.agents/skills/system/SKILL.md'), 'mine')
    writeFileSync(join(s.dir, '.claude/skills/intent'), 'mine')
    symlinkSync(s.origin, join(s.dir, '.agents/skills/test'))
    symlinkSync('/nowhere/AGENTS.md', join(s.dir, '.agents/AGENTS.md'))
    symlinkSync(join(s.home, 'current/.agents/skills/development'), join(s.dir, '.claude/skills/verify'))
    mkdirSync(join(s.dir, '.claude/skills/own'))
    const before = linked(s.dir)

    const other = { ...s, env: { ...s.env, SYSTEM_HOME: join(s.dir, 'other') } }
    mkdirSync(join(s.dir, 'other'))
    git(s.dir, 'clone', '--quiet', s.origin, join(s.dir, 'other/source'))
    const apart = await update(other).done
    assert.equal(apart.status, 0, apart.stderr)
    assert.deepEqual(linked(s.dir), before, 'a home other than ~/.system')
    assert.doesNotMatch(apart.stderr, /skills|AGENTS/)

    const run = await update(s).done
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(linked(s.dir), { ...links(s, ['.agents/skills', '.claude/skills']), ...before })
    assert.equal(readFileSync(join(s.dir, '.agents/skills/system/SKILL.md'), 'utf8'), 'mine')
    const named = run.stderr.split('\n').filter((line) => line.includes('left as it is'))
    assert.deepEqual(
      named.map((line) => line.split(' ')[2]).sort(),
      ['.agents/AGENTS.md', '.agents/skills/system', '.agents/skills/test', '.claude/skills/intent', '.claude/skills/verify'].map((path) => join(s.dir, path)),
    )
  })

  test('an update waits for the running Works, then restarts the Host on the new release, also one that went away and came back meanwhile, and fails when it stays away; older releases are pruned, --to goes back, waits alike and is followed by an update forward, and an update that knows no release before, or finds no Host, removes none', {
    timeout: 300_000,
    skip: systemd,
  }, async (t) => {
    const s = await installed(t)
    const firstPid = await startHost(s, true)
    writeFileSync(join(s.home, 'running'), '1')
    const root = (commitId: string) => join(s.home, 'releases', commitId)

    const second = commit(s.origin)
    const waiting = update(quick(s))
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
    const replaced = update(quick(s))
    await until('the update to wait', () => replaced.stderr().includes('waiting for 1 running Work'))
    writeFileSync(join(s.home, 'host.pid'), String(other.pid))
    writeFileSync(join(s.home, 'running'), '0')
    const beside = await replaced.done
    assert.deepEqual(JSON.parse(beside.stdout), { release: second, previous: s.first, restarted: false }, beside.stderr)
    assert.doesNotMatch(readFileSync(join(s.home, 'systemctl.log'), 'utf8'), /restart/)
    // Back to the first release and the Host of the unit, with a Work that runs.
    writeFileSync(join(s.home, 'host.pid'), String(firstPid))
    writeFileSync(join(s.home, 'running'), '1')
    repoint(s, s.first)

    // A Host that goes away during the wait and stays away ends the update before it switches.
    const left = update(quick(s, 5))
    await until('the update to wait', () => left.stderr().includes('waiting for 1 running Work'))
    process.kill(firstPid, 'SIGKILL')
    const away = await left.done
    assert.equal(away.status, 1, away.stderr)
    assert.match(away.stderr, /stopped answering[^\n]*\n.*no Host has answered.*nothing was changed/)
    assert.equal(current(s.home), `releases/${s.first}`)

    // One that the unit starts again meanwhile is waited for, and restarted on the new release as if it had never gone.
    const again = await startHost(s, true)
    const afterwards = update(quick(s, 1000))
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
    assert.equal((await update(hooked(s, watch)).done).status, 0)
    const looked = readFileSync(looks, 'utf8')
    assert.ok(looked.includes(`renameSync ${join(s.home, 'current')}: current is there`), looked)
    assert.doesNotMatch(looked, /current is missing/)
    assert.deepEqual(releases(s), [second, third].sort(), 'the first release is gone, the second is kept')
    const back = await update(s, '--to', second).done
    assert.deepEqual(JSON.parse(back.stdout), { release: second, previous: third, restarted: true }, back.stderr)
    assert.equal((await ask(s.home)).root, root(second))
    const backLauncher = readFileSync(join(s.home, 'bin', 'system'), 'utf8')
    assert.match(
      backLauncher,
      new RegExp(`# Fixture release ${readFileSync(join(root(second), 'version'), 'utf8')}\n`),
      "going back writes that release's launcher",
    )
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
    const waitingBack = update(quick(s), '--to', second)
    await Promise.race([waitingBack.done, until('--to to wait', () => waitingBack.stderr().includes('waiting for 1 running Work'))])
    assert.equal(waitingBack.child.exitCode, null, `--to did not wait: ${waitingBack.stderr()}`)
    assert.equal(current(s.home), `releases/${third}`, 'current is not switched while --to waits')
    assert.deepEqual([(await ask(s.home)).root, pid(s.home)], [root(third), forwardPid], 'the Host is not restarted while --to waits')
    writeFileSync(join(s.home, 'running'), '0')
    const waited = await waitingBack.done
    assert.deepEqual(JSON.parse(waited.stdout), { release: second, previous: third, restarted: true }, waited.stderr)
    assert.equal((await ask(s.home)).root, root(second))

    // `previous` is never the target: current is pointed at the other release, and the Host runs the target.
    repoint(s, third)
    const same = await update(s, '--to', second).done
    assert.deepEqual(JSON.parse(same.stdout), { release: second, previous: third, restarted: false }, same.stderr)
    assert.deepEqual(releases(s), [second, third].sort(), 'the other release is kept')

    // The Host runs the target and `current` names it: which release was before is not known.
    const repeated = await update(s, '--to', second).done
    assert.deepEqual(JSON.parse(repeated.stdout), { release: second, previous: null, restarted: false }, repeated.stderr)
    assert.deepEqual(releases(s), [second, third].sort(), 'the same update again keeps the way back')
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
    assert.deepEqual(releases(s), [second, third, hangs].sort(), 'the release the Host ran before the kill is kept')
    assert.match(resumed.stderr, /no Host answers/)

    // `main` moved on, to a release that does not come up either: `current` named one that no Host served from.
    const next = commit(s.origin, 'hang-serve')
    const moved = await update(s).done
    assert.deepEqual(JSON.parse(moved.stdout), { release: next, previous: hangs, restarted: false }, moved.stderr)
    assert.deepEqual(releases(s), [second, third, hangs, next].sort(), 'the release that served is kept when no Host answers')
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
    for (const rev of ['main', s.first.slice(0, 12), 'f'.repeat(40)]) {
      const run = await update(s, '--to', rev).done
      assert.equal(run.status, 1, `${rev}: ${run.stderr}`)
      assert.match(
        run.stderr,
        /^host update: git fetch in [^]*does not appear to be a git repository[^]*; no release was switched to$/m,
        `${rev}: ${run.stderr}`,
      )
      assert.doesNotMatch(run.stderr, /^ +at /m, `${rev}: no stack`)
      assert.equal(current(s.home), `releases/${third}`, `${rev}: current is not switched`)
      assert.deepEqual(releases(s), held, `${rev}: no release was added or removed`)
    }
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

  test('a remote that accepts and stays silent ends the fetch and the clone at their limits, each named before it starts, a clone that was ended leaves no source/, and nothing that git started goes on', {
    timeout: 300_000,
  }, async (t) => {
    const s = site(t)
    // What asks the remote is a child of git, and holds its connection for as long as it runs.
    const remote = async () => {
      const seen = { connections: 0, open: new Set<Socket>(), url: '' }
      const silent = createServer((socket) => {
        seen.connections++
        seen.open.add(socket)
        socket
          .on('error', () => {})
          .on('close', () => seen.open.delete(socket))
          .resume()
      })
      await new Promise<void>((listening) => silent.listen(0, '127.0.0.1', listening))
      t.after(() => silent.close())
      seen.url = `http://127.0.0.1:${(silent.address() as AddressInfo).port}/system`
      return seen
    }
    const [ofFetch, ofClone] = [await remote(), await remote()]
    git(join(s.home, 'source'), 'remote', 'set-url', 'origin', ofFetch.url)
    const [root, fresh] = [join(s.home, '..', 'code'), join(s.home, '..', 'fresh')]
    git(s.home, 'init', '--quiet', root)
    git(root, 'remote', 'add', 'origin', ofClone.url)
    mkdirSync(fresh, { mode: 0o700 })
    // Each has the short limit in its own update: one that took the other's would not end in the time of the test.
    const [fetched, cloned] = await Promise.all([
      launchdUpdate(s, { limits: { fetchMs: 3000, cloneMs: 600_000 } }),
      launchdUpdate({ ...s, home: fresh }, { root, limits: { fetchMs: 600_000, cloneMs: 3000 } }),
    ])
    assert.equal(fetched.status, 1, `fetch: ${fetched.stderr}`)
    assert.match(
      fetched.stderr,
      /^host update: fetching [^\n]* 3 s[^]*git fetch in .* failed: it took longer than 3 s; no release was switched to$/m,
      `fetch: ${fetched.stderr}`,
    )
    assert.equal(ofFetch.connections, 1, 'the fetch asked its remote once')
    await until('the end of what the fetch started', () => ofFetch.open.size === 0, 5000)
    assert.equal(cloned.status, 1, `clone: ${cloned.stderr}`)
    assert.match(
      cloned.stderr,
      /^host update: cloning [^\n]* 3 s[^]*git clone in .* failed: it took longer than 3 s; nothing was changed$/m,
      `clone: ${cloned.stderr}`,
    )
    assert.equal(ofClone.connections, 1, 'the clone asked its remote once')
    await until('the end of what the clone started', () => ofClone.open.size === 0, 5000)
    assert.deepEqual(
      readdirSync(fresh).filter((name) => !name.endsWith('.lock')),
      [],
      'a clone that was ended leaves no source/',
    )
  })

  /** The directories of boot trials in `dir`, a Host home or a temporary directory. */
  const trials = (dir: string) =>
    readdirSync(dir)
      .filter((name) => name.startsWith('system-trial-'))
      .sort()
  const alive = (id: number) => {
    try {
      return process.kill(id, 0)
    } catch {
      return false
    }
  }

  test('an update that is ended during its boot trial leaves no copy of the settings, and the next one removes what a killed update left but nothing in use', {
    timeout: 300_000,
  }, async (t) => {
    const s = site(t)
    const { home, tmp } = s
    writeFileSync(join(home, '.credentials.yaml'), 'a login')
    assert.equal((await update(s).done).status, 0)
    const other = site(t)
    other.env.TMPDIR = tmp
    const hangs = commit(s.origin, 'hang-check')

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
      assert.equal(alive(run.check), false, `${signal}: the trial has ended too`)
      assert.ok(alive(run.sleeper), `${signal}: what the trial left behind is not waited for`)
      assert.deepEqual(trials(home), [], signal)
      assert.equal(current(s.home), `releases/${s.first}`, `${signal}: current is not switched`)
    }

    const killed = await begun()
    killed.child.kill('SIGKILL')
    await killed.done
    await until('the killed trial to end', () => !alive(killed.check))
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
    // A lock asks for the real path of its directory once.
    const asks = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const real = fs.realpathSync
fs.realpathSync = (path, ...rest) => {
  if (path === ${JSON.stringify(updating)}) console.error('asked for a lock of the running trial')
  return real(path, ...rest)
}
syncBuiltinESMExports()`
    const beside = await update(hooked(other, asks)).done
    chmodSync(stuck, 0o700)
    rmSync(join(stuck, '..'), { recursive: true, force: true })
    assert.equal(beside.status, 0, beside.stderr)
    assert.match(beside.stderr, /could not remove .*system-trial-stuck1/)
    assert.equal(beside.stderr.split('asked for a lock of the running trial').length - 1, 1, 'none after the refused one, which its boot could meet')
    assert.deepEqual([...trials(tmp), 'system-trial-stuck1'].sort(), kept)
    for (const lock of locks) await lock.release()
    running.child.kill('SIGTERM')
    await running.done

    // A signal as the directory of the trial is made or removed.
    for (const call of ['mkdtempSync', 'rmSync'] as const) {
      const hook = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { ${call}: real } = fs
let done = false
fs.${call} = (path, ...rest) => {
  const made = real(path, ...rest)
  if (!done && /system-trial-[^/]*$/.test(path)) { done = true; process.kill(process.pid, 'SIGTERM') }
  return made
}
syncBuiltinESMExports()`
      const run = update(hooked(s, hook), '--to', call === 'mkdtempSync' ? hangs : s.first)
      await run.done
      assert.equal(run.child.signalCode, 'SIGTERM', `${call}: ${run.stderr()}`)
      assert.deepEqual(trials(home), [], call)
    }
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
    const second = commit(s.origin)
    const third = commit(s.origin)
    const dir = (id: string) => join(s.home, 'releases', id)
    const holds = (id: string) => git(dir(id), 'rev-parse', 'HEAD') === id && git(dir(id), 'status', '--porcelain', '--untracked-files=no') === ''
    /** Updates to `id`, whose directory is then what the commit holds, whatever it was. */
    const installs = async (id: string, was: string) => {
      const run = await update(s, '--to', id).done
      assert.equal(run.status, 0, `${was}: ${run.stderr}`)
      assert.ok(holds(id), was)
    }
    await installs(s.first, 'no directory')

    mkdirSync(dir(second), { recursive: true })
    writeFileSync(join(dir(second), 'half'), '')
    await installs(second, 'not a worktree at all')
    assert.equal(existsSync(join(dir(second), 'half')), false, 'what was in the directory is gone')

    // A worktree at the commit with a tracked file changed; it is `previous`, so it is kept, and current names the other.
    await installs(third, 'no directory')
    writeFileSync(join(dir(second), 'version'), 'changed')
    await installs(second, 'a tracked file changed')
    assert.equal(current(s.home), `releases/${second}`, 'current names the release put right')

    // The release current names is never removed.
    writeFileSync(join(dir(second), 'version'), 'changed')
    const log = readFileSync(join(s.home, 'corepack.log'), 'utf8')
    const refused = await update(s, '--to', second).done
    assert.equal(refused.status, 1, `the release current names was changed: ${refused.stderr}`)
    assert.ok(refused.stderr.includes(second), 'the reason names the release')
    assert.equal(readFileSync(join(s.home, 'corepack.log'), 'utf8'), log, 'nothing was installed')
    assert.equal(readFileSync(join(dir(second), 'version'), 'utf8'), 'changed', 'the directory current names is left as it is')
    assert.equal(current(s.home), `releases/${second}`, 'current still names it')

    rmSync(dir(third), { recursive: true })
    await installs(third, 'deleted by hand, its registration left in source/')

    git(s.home + '/source', 'worktree', 'remove', '--force', '--force', dir(second))
    git(s.home + '/source', 'worktree', 'add', '--quiet', '--detach', dir(second), s.first)
    await installs(second, 'a worktree of source/ whose HEAD is another commit')

    git(s.home + '/source', 'worktree', 'remove', '--force', '--force', dir(third))
    const clone = join(s.home, '..', 'clone')
    git(s.home, 'clone', '--quiet', s.origin, clone)
    git(clone, 'worktree', 'add', '--quiet', '--detach', dir(third), third)
    await installs(third, 'an unchanged worktree at the commit, of another clone of the origin')
    assert.equal(
      realpathSync(git(dir(third), 'rev-parse', '--path-format=absolute', '--git-common-dir')),
      realpathSync(join(s.home, 'source', '.git')),
      'the release is a worktree of source/',
    )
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

    // A Host that is not ready does not show that its release works: no release is removed.
    writeFileSync(join(s.home, 'not-ready'), '')
    const unready = commit(s.origin)
    const beside = await update(s).done
    assert.deepEqual(JSON.parse(beside.stdout), { release: unready, previous: s.first, restarted: false }, beside.stderr)
    assert.deepEqual(releases(s), [s.first, second, unready].sort(), 'an answer that is not ready removes nothing')
    rmSync(join(s.home, 'not-ready'))

    // A Host that predates `root` and `pid` is treated the same way, and which release it serves from is not known.
    writeFileSync(join(s.home, 'legacy'), '')
    const third = commit(s.origin)
    const legacy = await update(s).done
    assert.equal(legacy.status, 0, legacy.stderr)
    assert.deepEqual(JSON.parse(legacy.stdout), { release: third, previous: unready, restarted: false })
    assert.deepEqual(releases(s), [s.first, second, unready, third].sort(), 'the release this Host runs from is kept')
    assert.match(legacy.stderr, /not the unit system-host/)

    // A ready Host in a checkout shows nothing about a release. It falls silent once the update has switched.
    rmSync(join(s.home, 'legacy'))
    process.kill(hostPid)
    await until('the end of the Host', () =>
      ask(s.home).then(
        () => false,
        () => true,
      ),
    )
    await startHost(s, false, join(s.home, 'source'))
    commit(s.origin)
    appendFileSync(
      join(s.origin, 'packages', 'host', 'src', 'release.ts'),
      `(await import('node:fs')).writeFileSync(${JSON.stringify(join(s.home, 'silent'))}, '3')\n`,
    )
    git(s.origin, 'commit', '--quiet', '--all', '--amend', '--no-edit')
    const fourth = git(s.origin, 'rev-parse', 'HEAD')
    const checkout = await update(quick(s)).done
    assert.deepEqual(JSON.parse(checkout.stdout), { release: fourth, previous: third, restarted: false }, checkout.stderr)
    assert.match(checkout.stderr, /runs from the checkout/)
    assert.deepEqual(releases(s), [s.first, second, unready, third, fourth].sort(), 'a Host in a checkout has no release removed')
    assert.match(checkout.stderr, /no Host answers/, 'a Host that listens and stays silent does not answer')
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

  test('an update that launchd gives no pid line says what launchctl said, and that the Host still answers on the release before; one that could not restart the Host going back names the release that answers, or says that none does', {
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
    const onlyFirst = '1.[!1] 1.??* 2.*'
    const good = 'only the first print after the switch is answered, on a good release'
    await unconfirmed(good, onlyFirst, second, s.first, `answers on ${release(second)}`)
    assert.equal((await ask(s.home)).root, release(second), `${good}: the Host was restarted on it, and stays there`)

    const erring = commit(s.origin, 'error-serve')
    const errs = 'the same on a release that answers with an error'
    await unconfirmed(errs, onlyFirst, erring, second, 'does not answer on it')
    assert.ok(wasAsked(s, erring), `${errs}: the last ask got the error, which does not replace the message`)

    // The Host of the erring release is ended for one that answers, as an operator would.
    process.kill(pid(s.home), 'SIGKILL')
    await startHost(s, true)
    await unconfirmed('no answer going back from a release that never listens', '2.*', commit(s.origin, 'hang-serve'), second, 'does not answer on it')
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
      const came = await ready(
        service,
        home,
        '/h/releases/new',
        async (ms) => void (waited += ms),
        () => 0,
      )
      assert.equal(waited, 300_000, 'the print at 299.5 s was the last')
      return notUp({ service, commit: 'new', to: '/h/releases/old', came, back: true, status: undefined })
    }
    const failed = 'the Host did not come up on new; the update is back on old, and current names old and the Host answers on it'
    const unsure = (said: string) =>
      `the Host could not be confirmed on new; current names old and the Host answers on it; launchd named no process of the job system-host (launchctl said: ${said})`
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
    assert.equal(
      says('darwin', false, undefined),
      'the Host did not come up on new; the update is back on nothing, and current names nothing and the Host does not answer on it',
    )
    assert.equal(
      says('darwin', first, undefined, on(target, false)),
      `the Host could not be confirmed on new; current names nothing and the Host answers, not ready, on ${target}${lost('E1')}`,
    )

    assert.equal(says('linux', first, true), `${failed}answers on it`)
    assert.equal(says('linux', false, second), `${failed}does not answer on it`)
    // The release already installed: there was nothing to go back to, and `current` names it still.
    assert.equal(
      notUp({ service: serviceFor('linux', given), commit: 'old', to: old, came: false, back: undefined, status: undefined }),
      'the Host did not come up on old; current names old and the Host does not answer on it',
    )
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
