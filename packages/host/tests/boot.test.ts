/**
 * Boots a real Host through the launcher, each test in its own home. These guard a DSH upgrade and an edit of the Profile:
 * a row that stops mounting, or a Sandbox row that is no longer disabled, turns them red.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { defaultPlatform } from '../src/lock.ts'
import { prepareScratch, ScratchRefused } from '../src/scratch.ts'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')

function scratch(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'system-host-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Runs the launcher with only the given variables; the caller's own SYSTEM_HOME and DSH_HOME never leak in. */
function host(args: string[], homes: Record<string, string>) {
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  // A Host that never exits fails here, with status null, instead of hanging the run.
  const result = spawnSync(process.execPath, [launcher, ...args], { env: { ...rest, ...homes }, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('a Host boots the Profile: its rows are mounted, the Sandbox row is disabled, and a second boot does the same, in a home as deep as a boot trial', (t) => {
  const dir = scratch(t)
  // The longest home whose socket a Host can open has 90 bytes; the home of its trial is in it.
  const home = join(dir, 'h'.repeat(Math.max(1, 90 - dir.length - 1)), 'system-trial-AbC123')
  // What a turn of Muse has in the home while it runs is no part of it.
  const turn = 'system-muse-0123-AbC123'
  mkdirSync(join(home, turn), { recursive: true, mode: 0o700 })
  const expected = {
    ready: true,
    rows: [
      { id: 'storage', name: '@deepseek-ai/dsh-storage', state: 'mounted' },
      { id: 'storage-sqlite', name: '@deepseek-ai/dsh-storage-sqlite', state: 'mounted' },
      { id: 'storage-domain', name: '@deepseek-ai/dsh-storage-domain', state: 'mounted' },
      { id: 'attachment-local', name: '@deepseek-ai/dsh-attachment-local', state: 'mounted' },
      { id: 'subprocess', name: '@deepseek-ai/dsh-subprocess-local', state: 'mounted' },
      { id: 'sandbox', name: '@deepseek-ai/dsh-sandbox-local', state: 'disabled' },
      { id: 'credentials', name: '@deepseek-ai/dsh-credentials-local', state: 'mounted' },
      { id: 'artifacts', name: '@system/artifacts', state: 'mounted' },
      { id: 'work', name: '@system/work', state: 'mounted' },
      { id: 'tasks', name: '@system/host/tasks', state: 'mounted' },
      { id: 'research', name: '@system/research', state: 'mounted' },
      { id: 'research-flow', name: '@system/research/flow', state: 'mounted' },
      { id: 'claude-code', name: '@system/runtime/claude-code', state: 'mounted' },
      { id: 'codex', name: '@system/runtime/codex', state: 'mounted' },
      { id: 'gemini-website', name: '@system/website/gemini', state: 'mounted' },
      { id: 'chatgpt-website', name: '@system/website/chatgpt', state: 'mounted' },
      { id: 'muse-website', name: '@system/website/muse', state: 'mounted' },
      { id: 'checks', name: '@system/verification/checks', state: 'mounted' },
      { id: 'verifiers', name: '@system/verification', state: 'mounted' },
      { id: 'schedule', name: '@system/schedule', state: 'mounted' },
      { id: 'machines', name: '@system/host/machines', state: 'mounted' },
      { id: 'ui', name: '@system/ui/row', state: 'mounted' },
      { id: 'mcp', name: '@system/mcp/row', state: 'mounted' },
    ],
  }
  for (const boot of ['first', 'second']) {
    const run = host(['check'], { SYSTEM_HOME: home })
    assert.equal(run.status, 0, `${boot} boot: ${run.stderr}`)
    assert.deepEqual(JSON.parse(run.stdout), expected, `${boot} boot`)
  }
  assert.ok(existsSync(join(home, 'state.sqlite')), 'the store is created in the Host home')
  const lockFiles = defaultPlatform === 'darwin' ? ['host-check.lock', 'host.lock'] : []
  assert.deepEqual(
    readdirSync(home)
      .filter((name) => !name.startsWith('state.sqlite'))
      .sort(),
    [...lockFiles, turn],
    'a boot writes nothing but the store',
  )
})

test('a Host home that is open to others is closed and said once, a private one gives no line, and one of another user is refused', (t) => {
  const real = realpathSync(scratch(t))
  const link = join(scratch(t), 'link')
  symlinkSync(real, link)
  for (const mode of [0o755, 0o775, 0o710]) {
    chmodSync(real, mode)
    const run = host(['check'], { SYSTEM_HOME: link })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(statSync(real).mode & 0o777, 0o700)
    assert.equal(run.stderr, `host: the Host home ${real} had mode ${mode.toString(8)}, open to other users, and now has 700\n`)
  }
  assert.equal(host(['check'], { SYSTEM_HOME: link }).stderr, '')
  // A test cannot make a directory of another user; this one is root's.
  if (process.getuid?.() === 0) return
  for (const command of ['check', 'serve', 'update']) {
    const refused = host([command], { SYSTEM_HOME: '/usr' })
    assert.deepEqual([refused.status, refused.stdout], [1, ''])
    assert.match(refused.stderr, /^host: the Host home \/usr belongs to another user: set SYSTEM_HOME to a directory of your own\n$/)
  }
})

test('the Host home is ~/.system, never the DSH home of the environment, and a start copies no native library into the temporary directory', (t) => {
  const [userHome, dshHome, tmp] = [scratch(t), scratch(t), scratch(t)]
  const run = host(['check'], { HOME: userHome, DSH_HOME: dshHome, TMPDIR: tmp })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(existsSync(join(userHome, '.system', 'state.sqlite')), 'the store is in ~/.system')
  assert.equal(run.stderr, '', 'the home is made closed, not closed afterwards')
  assert.deepEqual([readdirSync(dshHome), readdirSync(tmp)], [[], []])
})

test('a boot needs bubblewrap on the PATH and nothing else: without a process namespace it says so and mounts nothing', {
  skip: process.platform === 'darwin' && 'bubblewrap needs Linux',
}, (t) => {
  const bin = scratch(t)
  const bwrap = join(bin, 'bwrap')
  symlinkSync(spawnSync('which', ['bwrap'], { encoding: 'utf8' }).stdout.trim(), bwrap)
  const run = host(['check'], { SYSTEM_HOME: scratch(t), PATH: bin })
  assert.equal(run.status, 0, run.stderr)

  const refused = (command: string, reason: RegExp) => {
    const home = scratch(t)
    const { status, stdout, stderr } = host([command], { SYSTEM_HOME: home, PATH: bin })
    assert.deepEqual([status, stdout, readdirSync(home)], [1, '', []], `${command}: ${stderr}`)
    assert.match(stderr, reason)
  }
  rmSync(bwrap)
  refused('check', /^host: no process namespace can be made: .*ENOENT/)
  writeFileSync(bwrap, '#!/bin/sh\necho "No permissions to create new namespace" >&2\nexit 1\n', { mode: 0o755 })
  refused('serve', /^host: no process namespace can be made: .*No permissions to create new namespace.*bubblewrap/)
})

test('on macOS a Host that cannot start a launchd job says so in the words of macOS and mounts nothing', {
  skip: process.platform !== 'linux' && 'needs a machine without launchctl: Linux',
}, (t) => {
  const home = scratch(t)
  const { status, stdout, stderr } = host(['serve'], {
    SYSTEM_HOME: home,
    NODE_OPTIONS: '--import=data:text/javascript,Object.defineProperty(process,`platform`,{value:`darwin`})',
  })
  assert.deepEqual([status, stdout, readdirSync(home)], [1, '', []], stderr)
  assert.match(
    stderr,
    /^host: no launchd job can be made for a command: a trial run failed \(\/bin\/launchctl bootstrap failed: .*ENOENT\)\. .*does not start: on macOS .*launchctl/,
  )
  assert.doesNotMatch(stderr, /bubblewrap|namespace/)
})

test('without a command the Host prints its usage and exits 2', (t) => {
  const run = host([], { SYSTEM_HOME: scratch(t) })
  assert.deepEqual([run.status, run.stdout], [2, ''], run.stderr)
  assert.match(run.stderr, /host serve /)
  // On macOS `unit` prints something else, and the usage names it.
  const mac = spawnSync(process.execPath, ['--import', asMac(501), launcher], { encoding: 'utf8', timeout: 120_000 })
  assert.match(mac.stderr, /host unit     print the launchd property list that runs serve/)
})

/** The platform and the user are what the launcher is given; on macOS only the user differs from the real one. */
const asMac = (uid: number) => `data:text/javascript,Object.defineProperty(process,'platform',{value:'darwin'});process.geteuid=()=>${uid}`

/** The operator's own layer over the Profile: `cordis.patch.yml` in the Host home. */
test('unit prints a systemd user unit that serves from this checkout with this Node, and boots nothing', {
  skip: process.platform === 'darwin' && 'Linux: on macOS `unit` prints a launchd property list',
}, (t) => {
  const home = scratch(t)
  const node = resolve(process.execPath, '..')
  const result = host(['unit'], { SYSTEM_HOME: home, PATH: `/opt/a/bin:/usr/bin::/opt/a/bin:${node}` })
  assert.equal(result.status, 0, result.stderr)
  const lines = result.stdout.split('\n')
  for (const line of [
    `ExecStart="${process.execPath}" "${launcher}" serve`,
    // Node's own directory first, so a Worker and the Check find the same Node, corepack and pnpm the Host runs on.
    `Environment="PATH=${node}:/opt/a/bin:/usr/bin"`,
    `Environment="SYSTEM_HOME=${home}"`,
    // Usage (2) and a Host already on this home (3) are not cured by starting again.
    'RestartPreventExitStatus=2 3',
    'Restart=on-failure',
    'RestartSec=60',
    // A stop signals the Host alone: it ends its Attempts itself, before a child that died could look like a failure.
    'KillMode=mixed',
    // What starts it at the boot or login.
    'WantedBy=default.target',
  ])
    assert.ok(lines.includes(line), `${line}\n${result.stdout}`)
  // Whatever number of crashes, systemd starts the Host again: `[Unit]` is where it reads the limit, and 0 is none.
  assert.ok(lines.slice(0, lines.indexOf('[Service]')).includes('StartLimitIntervalSec=0'), result.stdout)
  assert.deepEqual(readdirSync(home), [], 'printing the unit boots nothing and writes nothing')

  assert.doesNotMatch(host(['unit'], { HOME: home }).stdout, /SYSTEM_HOME/, 'the default Host home needs no line')
  // On a full disk the unit is not whole, and a command that goes on would put it in the place of one that works.
  const full = spawnSync('/bin/sh', ['-c', '"$0" "$1" unit > /dev/full', process.execPath, launcher], {
    env: { ...process.env, SYSTEM_HOME: home },
    encoding: 'utf8',
    timeout: 120_000,
  })
  assert.equal(full.status, 1, full.stderr)
  assert.match(full.stderr, /^host unit: the unit was not written whole \(ENOSPC[^\n]*\)[^\n]*\n$/)
})

/** What a real XML parser reads in a property list: Python's, which takes it through expat. */
function plist(text: string): unknown {
  const run = spawnSync('python3', ['-I', '-c', 'import json, plistlib, sys; print(json.dumps(plistlib.loads(sys.stdin.buffer.read())))'], {
    input: text,
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

test('unit prints on macOS a launchd property list whose strings are read back as they were, and boots nothing', (t) => {
  const dir = scratch(t)
  const home = join(dir, `a home & "its" 'logs' <here>`)
  mkdirSync(home)
  const node = resolve(process.execPath, '..')
  const odd = `/opt/a b/&amp;/"q"/'s'/<bin>`
  const run = spawnSync(process.execPath, ['--import', asMac(501), launcher, 'unit'], {
    env: { ...process.env, SYSTEM_HOME: home, PATH: `${odd}:/usr/bin::${odd}:${node}` },
    encoding: 'utf8',
    timeout: 120_000,
  })
  assert.equal(run.status, 0, run.stderr)
  assert.deepEqual(plist(run.stdout), {
    Label: 'system-host',
    UserName: userInfo().username,
    ProgramArguments: [process.execPath, launcher, 'serve'],
    EnvironmentVariables: { PATH: `${node}:${odd}:/usr/bin`, SYSTEM_HOME: home },
    RunAtLoad: true,
    KeepAlive: true,
    ExitTimeOut: 30,
    ThrottleInterval: 5,
    StandardOutPath: join(home, 'logs', 'host.out.log'),
    StandardErrorPath: join(home, 'logs', 'host.err.log'),
  })
  assert.deepEqual(readdirSync(home), [], 'printing it boots nothing and writes nothing')

  // The default Host home needs no variable, and its logs are still named in full.
  const { SYSTEM_HOME: _system, ...rest } = process.env
  const own = spawnSync(process.execPath, ['--import', asMac(501), launcher, 'unit'], { env: { ...rest, HOME: dir }, encoding: 'utf8', timeout: 120_000 })
  const read = plist(own.stdout) as { EnvironmentVariables: object; StandardOutPath: string }
  assert.deepEqual(Object.keys(read.EnvironmentVariables), ['PATH'])
  assert.equal(read.StandardOutPath, join(dir, '.system', 'logs', 'host.out.log'))

  // As root, under sudo for one, the list would run the Host and its Workers as root.
  const root = spawnSync(process.execPath, ['--import', asMac(0), launcher, 'unit'], {
    env: { ...process.env, SYSTEM_HOME: home },
    encoding: 'utf8',
    timeout: 120_000,
  })
  assert.deepEqual([root.status, root.stdout], [2, ''], root.stderr)
  assert.match(root.stderr, /as root.*run it as the user the Host is for/)
})

/** Starts a command that goes on until it is ended; `exited` has its status and the signal it died of. */
function start(t: TestContext, args: string[], homes: Record<string, string>) {
  const child = spawn(process.execPath, [launcher, ...args], {
    env: { ...process.env, ...homes },
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 120_000,
    killSignal: 'SIGKILL',
  })
  t.after(() => child.kill('SIGKILL'))
  const exited = once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>
  /** Its first line, which `serve` and `scratch` print once they listen. */
  const line = async () => {
    const [text] = (await Promise.race([
      once(createInterface({ input: child.stdout }), 'line'),
      exited.then((ended) => assert.fail(`it ended before it listened: ${ended}`)),
    ])) as [string]
    return JSON.parse(text)
  }
  return { child, exited, line }
}

test('serve beside a running check ends with a status after which the unit starts it again, and says that a check holds the home; beside a serving Host it exits 3', {
  timeout: 300_000,
}, async (t) => {
  const home = scratch(t)
  // A check that holds the home stands still where it reads its settings, a pipe that nothing is written to.
  const settings = join(home, 'cordis.patch.yml')
  assert.equal(spawnSync('mkfifo', [settings]).status, 0)
  const check = start(t, ['check'], { SYSTEM_HOME: home })
  let pipe: number | undefined
  while (pipe === undefined) {
    assert.equal(check.child.exitCode ?? check.child.signalCode, null, 'the check ended before it read its settings')
    // Refused until something reads the pipe.
    try {
      pipe = openSync(settings, constants.O_WRONLY | constants.O_NONBLOCK)
    } catch {
      await sleep(50)
    }
  }
  t.after(() => closeSync(pipe))
  const beside = host(['serve'], { SYSTEM_HOME: home })
  const another = host(['check'], { SYSTEM_HOME: home })
  // Not one of `RestartPreventExitStatus=2 3`.
  assert.deepEqual([beside.status, beside.stdout], [1, ''], beside.stderr)
  assert.match(beside.stderr, /^host: a Host check is already running on [^\n]*\n$/)
  assert.deepEqual([another.status, another.stdout], [3, ''], another.stderr)
  check.child.kill('SIGKILL')
  await check.exited
  rmSync(settings)

  const serving = start(t, ['serve'], { SYSTEM_HOME: home })
  await serving.line()
  const second = host(['serve'], { SYSTEM_HOME: home })
  assert.equal(second.status, 3, second.stderr)
  assert.match(second.stderr, /a Host is already running on /)
  serving.child.kill('SIGTERM')
  assert.deepEqual(await serving.exited, [0, null])
})

test('a scratch Host refuses an Account whose Attempts it cannot keep in its own directory, and leaves a row that lists none as it is', async (t) => {
  const home = scratch(t)
  const far = {
    id: 'antigravity',
    name: '@system/runtime/antigravity',
    config: { root: '/var/lib/a', accounts: [{ ref: 'antigravity/1', model: 'gemini-4-neon-high' }] },
  }
  const bare = { id: 'bare', name: '@system/runtime/claude-code' }
  // What a row runs decides, not its id.
  const second = { id: 'second', name: '@system/runtime/claude-code', config: { accounts: [{ ref: 'claude-code/2', tokenRef: 'TOKEN_2' }] } }
  const third = { id: 'third', name: '@system/runtime/codex', config: { sandbox: true, accounts: [{ ref: 'codex/2' }] } }
  overrides(home, JSON.stringify([{ insert: [far, second, third, bare] }]))
  const prepare = (...accounts: string[]) => prepareScratch(home, resolve(import.meta.dirname, '..', 'cordis.yml'), accounts)
  await assert.rejects(
    prepare('codex/2', 'antigravity/1'),
    (error) => error instanceof ScratchRefused && /^the row antigravity of the Account antigravity\/1 runs @system\/runtime\/antigravity: /.test(error.message),
  )
  await assert.rejects(prepare('codex/9'), /the settings list no Account codex\/9; they list /)
  const { attempts, patches, remove } = await prepare('claude-code/2', 'codex/2')
  remove()
  const given = (id: string) => patches.findLast((patch) => patch.id === id) as { disabled?: boolean; config?: { root?: string; denyRead?: string[] } }
  for (const id of ['second', 'third']) assert.deepEqual([given(id).config?.root, given(id).config?.denyRead], [attempts, [home]], id)
  assert.equal(given('codex'), undefined, 'a row that lists no Account has no Worker, so it is left as it is')
  assert.equal(given('bare'), undefined)
})

test('a backup goes on when a directory of logins is gone before it is listed, and follows no entry that is a link into `backups/`', (t) => {
  const home = scratch(t)
  assert.equal(host(['check'], { SYSTEM_HOME: home }).status, 0)
  const gone = join(home, 'accounts', 'codex', '1')
  mkdirSync(gone, { recursive: true })
  // The destination is elsewhere, so only the rule on `backups/` itself keeps this out of the copy.
  mkdirSync(join(home, 'backups'))
  writeFileSync(join(home, 'backups', 'old.yml'), '[]\n')
  symlinkSync(join(home, 'backups', 'old.yml'), join(home, 'cordis.patch.yml'))
  const removes = `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
const { readdirSync, rmdirSync } = fs
fs.readdirSync = (path, ...rest) => {
  if (String(path).endsWith('/accounts/codex/1')) rmdirSync(path)
  return readdirSync(path, ...rest)
}
syncBuiltinESMExports()`
  const run = host(['backup', '--to', scratch(t)], { SYSTEM_HOME: home, NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(removes)}` })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(existsSync(gone), false, 'it went while the backup ran')
  assert.deepEqual((JSON.parse(run.stdout) as { leftOut: string[] }).leftOut, ['cordis.patch.yml'])
})

function overrides(home: string, text: string): string {
  const file = join(home, 'cordis.patch.yml')
  writeFileSync(file, text)
  return file
}

test('a row that cannot mount makes the Host not ready: check names the row and exits 1, and serve does not serve', (t) => {
  const home = scratch(t)
  // The row waits for a service that no row provides, so it never mounts.
  overrides(home, "- insert:\n    - id: waiting\n      name: '@deepseek-ai/dsh-attachment-local'\n      inject: [serviceNobodyProvides]\n")
  const run = host(['check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 1, run.stderr)
  const report = JSON.parse(run.stdout) as { ready: boolean; rows: { id: string; state: string }[] }
  assert.equal(report.ready, false)
  assert.deepEqual(
    report.rows.filter((row) => row.state === 'not mounted').map((row) => row.id),
    ['waiting'],
  )
  const served = host(['serve'], { SYSTEM_HOME: home })
  assert.deepEqual([served.status, served.stdout], [1, ''], served.stderr)
  assert.match(served.stderr, /not ready, so it does not serve: .*"waiting"/)
})

test("the operator's overrides in the Host home are applied and left as written, and what is no list of patches or gives a row a wrong value stops the boot", (t) => {
  const home = scratch(t)
  const mine = "# The operator's overrides.\n- id: claude-code\n  disabled: true\n"
  const file = overrides(home, mine)
  const run = host(['check'], { SYSTEM_HOME: home })
  assert.equal(run.status, 0, run.stderr)
  assert.equal(readFileSync(file, 'utf8'), mine)
  const { rows } = JSON.parse(run.stdout) as { rows: { id: string; state: string }[] }
  assert.equal(rows.find((row) => row.id === 'claude-code')?.state, 'disabled')
  for (const [text, why] of [
    ['not: a list\n', /cordis\.patch\.yml/],
    ['- { id: work, config: { slots: 0 } }\n', /slots/],
    ['- { id: work, config: { checks: 1.5 } }\n', /checks/],
  ] as const) {
    overrides(home, text)
    const refused = host(['check'], { SYSTEM_HOME: home })
    assert.equal(refused.status, 1, text)
    assert.match(refused.stderr, why)
  }
})
