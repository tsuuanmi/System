#!/usr/bin/env node
// The `system` entry (`bin` of this package's package.json; ADR-0004 decision 2): `system init` creates or refreshes
// the `system` DSH profile (and, on Linux, the Host's user unit); `update` moves the install
// to the newest checked commit of `main` (@system/install's update.mjs); `host` and
// `doctor` run `dsh --profile system "$@"`, and every other command is a thin
// client of the Host (client.ts). Run as `node <this file>`: the executable bit is not needed.
//
// Under a Node older than 24.9 this file still has to load, to pick the newer Node: it statically imports only plain-JavaScript
// modules of @system/install (service.mjs), and loads everything else after the choice.
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { constants, homedir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MIN_NODE, checkoutEntry, hostCommand, installEntry, installProfile, installRoot, launcherText, nodeChoice, scheduleUnits, schedulesDir, serviceMode, supervise, syncScheduleUnits, unitPath, unitText } from '@system/install/service'

const PROFILE = 'system'

const USAGE: Record<string, string> = {
  init: `usage: system init [--no-service]

Create or refresh the \`system\` DSH profile (the System bundle, an operator patch file created once) and run
\`dsh plugin install\`. On Linux, for the default home, it also writes the Host's user unit and the Schedule units;
it never enables or starts any. Nothing runs when --help or -h is given.

  --no-service   do not write the user unit (also SYSTEM_NO_SERVICE=1)
  -h, --help     print this text and exit
`,
  update: `usage: system update [--wait <minutes>] [--to <release>]
       system update --finish-pending

Move the install (~/.system, or SYSTEM_INSTALL) to the newest commit of main that passed its required checks.

  --wait <minutes>   how long to wait for the new release's Host (default 75)
  --to <release>     switch back to a release kept in releases/
  --finish-pending   finish the install check of a release that has one pending
  -h, --help         print this text and exit
`,
}
// `--help` never runs a command: answered before anything is read, created or started.
{
  const [command, ...rest] = process.argv.slice(2)
  if (command !== undefined && Object.hasOwn(USAGE, command) && rest.some((arg) => arg === '--help' || arg === '-h')) {
    process.stdout.write(USAGE[command]!)
    process.exit(0)
  }
}
const self = fileURLToPath(import.meta.url)
const repo = resolve(dirname(self), '..', '..', '..')
// A release of the install runs as the install's `current` link, so the profile, the unit and the Host's
// look for new code all follow a switch of that link (`system update`); a checkout runs as itself.
const install = installRoot(repo, existsSync)
// What units run: an install's own launcher (lay-2), a checkout's own entry (this file).
const entry = installEntry(repo, existsSync)
process.env.SYSTEM_CODE ??= install
const home = process.env.DSH_HOME || join(homedir(), '.dsh')
const profileDir = join(home, 'profiles', PROFILE)
const dshBin = join(repo, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')

// A reader that closed the pipe early (`system work show <id> | head -1`): stop quietly with 141, the status
// of a Unix tool killed by SIGPIPE (Node ignores that signal, so the write fails with EPIPE instead).
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EPIPE') process.exit(141)
    throw error
  })
}

/**
 * End the process with `code` once stdout and stderr have handed everything to the kernel: on a pipe a write is
 * asynchronous, and `process.exit` drops what is still queued (a pipe holds 64 KiB). The exit stays explicit:
 * the Host's socket and its timers can keep the event loop alive after the command is done.
 */
async function finish(code: number): Promise<never> {
  await Promise.all([process.stdout, process.stderr].map((stream) => new Promise<void>((done) => { stream.write('', () => done()) })))
  process.exit(code)
}

function fail(message: string): never {
  process.stderr.write(`system: ${message}\n`)
  process.exit(1)
}

/** Run a child with this terminal; SIGTERM sent here reaches it, and its exit status is the result. */
function run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((done) => {
    const child = spawn(command, args, { stdio: 'inherit', env })
    child.on('error', (error) => fail(error.message))
    const onTerm = (): void => { child.kill('SIGTERM') }
    // At a terminal, Ctrl-C reaches the child itself, and a second one from here would force its exit.
    const onInt = (): void => { if (!process.stdin.isTTY) child.kill('SIGINT') }
    child.on('exit', (code, signal) => {
      process.off('SIGTERM', onTerm)
      process.off('SIGINT', onInt)
      done(code ?? 128 + (signal ? constants.signals[signal] ?? 0 : 0))
    })
    process.on('SIGTERM', onTerm)
    process.on('SIGINT', onInt)
  })
}

const nodes = join(homedir(), '.nvm', 'versions', 'node')
const choice = nodeChoice(process.versions.node, existsSync(nodes) ? readdirSync(nodes) : [])
if (choice.use === 'none') fail(`DSH 0.2.2-rc.5 needs Node >=${MIN_NODE}; this is ${process.version} and no Node 24 of that version is under ${nodes}: run \`nvm install 24\``)
if (choice.use === 'other') await finish(await run(join(nodes, choice.version, 'bin', 'node'), [self, ...process.argv.slice(2)], process.env))
if (!existsSync(dshBin)) fail(`DSH is not installed at ${dshBin}: run \`corepack pnpm install\` in ${repo}`)
if (!existsSync(join(repo, 'packages', 'cli', 'lib', 'row.js')) || !existsSync(join(repo, 'packages', 'cli', 'lib', 'client.js')) || !existsSync(join(repo, 'packages', 'schedule', 'lib', 'index.js'))) fail(`the System app is not built: run \`corepack pnpm build\` in ${repo}`)

/** Every command but `init`, `update`, `host` and `doctor` goes to the Host; a leading flag is for DSH. */
const thin = (args: string[]): boolean => args.length > 0 && !args[0]!.startsWith('-') && !['host', 'doctor'].includes(args[0]!)

function dsh(args: string[]): Promise<number> {
  // `dsh plugin` runs pnpm from PATH: use the workspace's pinned copy.
  const path = [join(repo, 'node_modules', '.bin'), process.env.PATH].filter(Boolean).join(':')
  return run(process.execPath, [dshBin, ...args], { ...process.env, DSH_HOME: home, PATH: path })
}

/** The Host's user unit (default home only), or why there is none. It is never enabled or started here. */
async function installService(args: string[]): Promise<void> {
  const mode = serviceMode({ home, homedir: homedir(), platform: process.platform, args, env: process.env })
  if (mode === 'skip') return
  if (mode === 'foreground') {
    process.stdout.write(`no service for ${home} (only ~/.dsh gets one): run \`system host\` in the foreground, with DSH_HOME=${home}\n`)
    return
  }
  const unit = unitPath(homedir())
  mkdirSync(dirname(unit), { recursive: true })
  // An install's profile file (`~/.system/profile.yml`: the Accounts and Effects of this machine) is the Host's patch.
  const profile = installProfile(repo, existsSync)
  writeFileSync(unit, unitText({ node: process.execPath, entry, home, path: process.env.PATH ?? '', patch: profile && existsSync(profile) ? profile : undefined }))
  process.stdout.write(`service unit written: ${unit}\n`)
  await installSchedules(dirname(unit))
  for (const [command, ...rest] of [['systemctl', '--user', 'daemon-reload'], ['loginctl', 'enable-linger', userInfo().username]] as [string, ...string[]][]) {
    const ran = spawnSync(command, rest, { stdio: 'inherit' })
    if (ran.error || ran.status !== 0) process.stderr.write(`system: \`${[command, ...rest].join(' ')}\` failed${ran.error ? `: ${ran.error.message}` : ` with status ${ran.status}`}\n`)
  }
  process.stdout.write('to run the Host as a service: systemctl --user enable --now system\n')
}

/**
 * The user units of each Schedule file under `<install>/schedules` (ADR-0020 decision 6): written when new or
 * changed, removed when their file is gone, never enabled. A file that does not parse is said on stderr, fails
 * `init`, and leaves its earlier units alone.
 */
async function installSchedules(unitDir: string): Promise<void> {
  const dir = schedulesDir(process.env.SYSTEM_INSTALL || join(homedir(), '.system'))
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.yaml')).sort() : []
  const { readSchedule } = await import(pathToFileURL(join(repo, 'packages', 'schedule', 'lib', 'index.js')).href) as { readSchedule(file: string): { at: string[]; checkAt?: string } }
  const schedules: { name: string; file: string; at: string[]; checkAt?: string }[] = []
  const keep: string[] = []
  for (const file of files) {
    const name = basename(file, '.yaml')
    try {
      const { at, checkAt } = readSchedule(join(dir, file))
      schedules.push({ name, file: join(dir, file), at, checkAt })
    } catch (error) {
      keep.push(name)
      process.stderr.write(`system: ${(error as Error).message}\n`)
      process.exitCode = 1
    }
  }
  const wanted = scheduleUnits({ node: process.execPath, entry, home, path: process.env.PATH ?? '', schedules })
  const { written, removed } = syncScheduleUnits(unitDir, wanted, keep)
  for (const file of written) process.stdout.write(`schedule unit written: ${join(unitDir, file)}\n`)
  for (const file of removed) process.stdout.write(`schedule unit removed: ${join(unitDir, file)}\n`)
  if (written.length) process.stdout.write('to run a Schedule: systemctl --user enable --now system-schedule-<name>.timer\n')
}

/** The install's launcher (lay-2), for a release of an install; a checkout runs its own entry. */
function installLauncher(): void {
  if (entry === checkoutEntry(repo)) return
  mkdirSync(dirname(entry), { recursive: true })
  writeFileSync(entry, launcherText(), { mode: 0o755 })
  chmodSync(entry, 0o755)
  process.stdout.write(`launcher written: ${entry} (link it as \`system\` on PATH)\n`)
}

async function init(args: string[]): Promise<void> {
  const manifestPath = join(profileDir, 'package.json')
  const current = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) as { dependencies?: object; dsh?: { profile?: object } } : {}
  // The bundle list is exactly the System bundle; other manifest fields are kept.
  const manifest = {
    ...current,
    name: `dsh-profile-${PROFILE}`,
    private: true,
    dependencies: { ...current.dependencies, '@system/bundle': `link:${join(install, 'packages', 'bundle')}` },
    dsh: { ...current.dsh, profile: { ...current.dsh?.profile, bundles: ['@system/bundle'] } },
  }
  mkdirSync(profileDir, { recursive: true, mode: 0o700 })
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  try {
    // The operator's patch layer is created once and never overwritten.
    writeFileSync(join(profileDir, 'cordis.patch.yml'), '# Operator overrides for the system profile.\n[]\n', { flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const status = await dsh(['plugin', '--profile', PROFILE, 'install'])
  if (status !== 0) fail(`dsh plugin install failed with status ${status}`)
  process.stdout.write(`profile ready: ${profileDir}\n`)
  installLauncher()
  await installService(args)
}

/** The deps of `update` and of `finishPending` that read and write the install's files. */
const files = {
  write: (path: string, text: string, mode?: number): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); if (mode !== undefined) chmodSync(path, mode) },
  read: (path: string): string | undefined => { try { return readFileSync(path, 'utf8') } catch { return undefined } },
  remove: (path: string): void => { rmSync(path, { force: true }) },
  exists: existsSync,
  switchLink: (link: string, target: string): void => { rmSync(`${link}.new`, { force: true }); symlinkSync(target, `${link}.new`); renameSync(`${link}.new`, link) },
}

/** `system update [--wait <minutes>] [--to <release>]`: see update.mjs. */
async function runUpdate(args: string[]): Promise<number> {
  const { update } = await import('@system/install/update')
  const at = args.indexOf('--wait')
  const waitMs = (at >= 0 ? Number(args[at + 1]) : 75) * 60_000
  if (!(waitMs > 0)) fail('--wait takes a number of minutes')
  const toAt = args.indexOf('--to')
  const to = toAt >= 0 ? args[toAt + 1] : undefined
  if (toAt >= 0 && !to) fail('--to takes a release (a commit in ~/.system/releases)')
  const base = process.env.SYSTEM_INSTALL || join(homedir(), '.system')
  mkdirSync(join(base, 'releases'), { recursive: true })
  const path = [dirname(process.execPath), process.env.PATH].filter(Boolean).join(':')
  /** Run a command with its output shown and kept; resolves its status and output. */
  const capture = (command: string, args: string[], cwd?: string): Promise<{ status: number; stdout: string }> => new Promise((done) => {
    const child = spawn(command, args, { cwd, stdio: ['inherit', 'pipe', 'inherit'], env: { ...process.env, PATH: path } })
    let stdout = ''
    child.stdout.on('data', (data) => { stdout += data; process.stdout.write(data) })
    child.on('error', (error) => done({ status: 127, stdout: `${error.message}\n` }))
    child.on('exit', (code) => done({ status: code ?? 1, stdout }))
  })
  const origin = spawnSync('git', ['-C', repo, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).stdout.trim()
  return update({
    to,
    install: base,
    // update.mjs runs the entry as a command; it is a file for Node, so it runs as `node <entry>` (no executable bit needed).
    cli: entry,
    origin,
    unit: unitPath(homedir()),
    run: (command, args, cwd) => command === entry ? capture(process.execPath, [entry, ...args], cwd) : capture(command, args, cwd),
    ...files,
    readlink: (link) => { try { return readlinkSync(link) } catch { return undefined } },
    releases: () => readdirSync(join(base, 'releases')),
    // A hello of the new code: accepted only by a Host running it; to a Host of other code, the ask to upgrade.
    probe: async (release) => {
      const { VERSION, connectHello } = await import(pathToFileURL(join(release, 'packages', 'host', 'lib', 'index.js')).href) as typeof import('@system/host')
      const { socketPath } = await import(pathToFileURL(join(release, 'packages', 'host', 'lib', 'process.js')).href) as typeof import('@system/host/process')
      try {
        const client = await connectHello(socketPath(home), { version: VERSION, caller: { type: 'agent', operatorId: userInfo().username } })
        client.close()
        return true
      } catch {
        return false
      }
    },
    sleep: (ms) => new Promise((done) => { setTimeout(done, ms) }),
    now: Date.now,
    log: (line) => process.stderr.write(`system update: ${line}\n`),
    waitMs,
  })
}

/** `system update --finish-pending`: what a Host started on a release with a pending install check runs (Item upd-1); see update.mjs. */
async function finishPendingCheck(): Promise<number> {
  const { finishPending } = await import('@system/install/update')
  const base = process.env.SYSTEM_INSTALL || join(homedir(), '.system')
  return finishPending({
    install: base,
    commit: basename(realpathSync(repo)),
    alive: (pid) => { try { process.kill(pid, 0); return true } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' } },
    run: (command, args) => new Promise((done) => {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], env: process.env })
      let stdout = ''
      child.stdout.on('data', (data) => { stdout += data; process.stdout.write(data) })
      child.on('error', (error) => done({ status: 127, stdout: `${error.message}\n` }))
      child.on('exit', (code) => done({ status: code ?? 1, stdout }))
    }),
    ...files,
    log: (line) => process.stderr.write(`system update: ${line}\n`),
  })
}

const args = process.argv.slice(2)
if (args[0] === 'mcp' && !process.env.SYSTEM_MCP_CHILD) {
  // Item mcp-2: a small front keeps the session's stdio and runs the MCP server of the release `current` points to (mcp-front.mjs).
  const { front } = await import(pathToFileURL(join(repo, 'packages', 'mcp-server', 'bin', 'mcp-front.mjs')).href) as { front(options: { install: string; args: string[] }): Promise<number> }
  await finish(await front({ install, args: args.slice(1) }))
} else if (args[0] === 'init') await init(args.slice(1))
else if (args[0] === 'update' && args[1] === '--finish-pending') await finish(await finishPendingCheck())
else if (args[0] === 'update') await finish(await runUpdate(args.slice(1)))
else if (thin(args)) {
  // The Host's thin client does not boot DSH: no profile is needed to ask a Host.
  const { main } = await import('./client.ts')
  // The MCP server is `@system/mcp-server`'s; the client takes it only for `system mcp`. Loaded by path, as that package depends on this one.
  const runMcp = args[0] === 'mcp' ? (await import(pathToFileURL(join(repo, 'packages', 'mcp-server', 'lib', 'mcp.js')).href) as { runMcp: Parameters<typeof main>[2] }).runMcp : undefined
  // `system items carry` is `@system/schedule`'s; the client takes it as an extension of its program.
  const { itemsCommand } = await import(pathToFileURL(join(repo, 'packages', 'schedule', 'lib', 'index.js')).href) as { itemsCommand: NonNullable<Parameters<typeof main>[3]>[number] }
  await finish(await main(args, home, runMcp, [itemsCommand]))
} else {
  if (!existsSync(join(profileDir, 'package.json'))) fail(`no ${PROFILE} profile under ${home}/profiles: run \`system init\` first`)
  if (hostCommand(args) && args.includes('--supervise')) {
    // The development setup, without systemd: stay small, and run the Host again after it stopped for new code.
    let stopped = false
    for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { stopped = true })
    const inner = args.filter((arg) => arg !== '--supervise')
    // Each run starts the entry of the install afresh, so after an upgrade it runs the code `current` points to now.
    await finish(await supervise({ run: () => run(process.execPath, [entry, ...inner], process.env), stopped: () => stopped, log: (line) => process.stderr.write(`system host: ${line}\n`) }))
  }
  await finish(await dsh(['--profile', PROFILE, ...args]))
}
