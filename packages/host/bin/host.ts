#!/usr/bin/env node
/**
 * The Host launcher. It boots the Profile, the Cordis configuration file beside this package, in this process: DSH's boot
 * library starts Cordis, mounts the Loader on the file and waits for the rows. `check` reports the rows and exits;
 * `serve` keeps the Host running and answers clients on a socket in the Host home. `unit`, `update` and `backup` boot
 * nothing in this process: `unit` prints the systemd unit (on macOS the launchd property list) that runs `serve`, `update` installs a release into the Host
 * home and switches the Host to it, and `backup` copies what the Host knows into a new directory. `scratch` serves like
 * `serve`, on a temporary home and repository it removes when it stops.
 */
import { realpathSync, writeFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { boot, loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { perform } from '@system/api'
import { hostHome, serve, socketPath } from '@system/api/socket'
import type { Beside } from '@system/ui/beside'
import { namespaceRemedy, probeNamespace } from '@system/work/processes'
import { keepAwake } from '../src/awake.ts'
import { backupHome, BackupFailed } from '../src/backup.ts'
import { goals, handlers, listReads, mountedOf } from '../src/handlers.ts'
import { openHome } from '../src/home.ts'
import { readiness, type LoaderView } from '../src/index.ts'
import { approvedLists } from '../src/items.ts'
import { openLastUse } from '../src/last-use.ts'
import { acquireLock, acquireToServe, LockHeld } from '../src/lock.ts'
import { handlersFor } from '../src/machines.ts'
import { unitLauncher, update, UpdateFailed } from '../src/release.ts'
import { limitWorks, prepareScratch, ScratchRefused, type Scratch } from '../src/scratch.ts'
import { configNow, followSettings } from '../src/settings.ts'
import { plistText, unitText } from '../src/unit.ts'

const NAME = 'host'
const USAGE = `usage: host check    boot the Profile, print the state of every row as JSON, and exit
       host serve    boot the Profile and answer clients until stopped (SIGTERM or SIGINT)
       host unit     print the ${process.platform === 'darwin' ? 'launchd property list' : 'systemd user unit'} that runs serve from this checkout or install, and exit
       host update [--to <rev>]
                     install a release (origin/main, or <rev>) in the Host home and switch the Host to it
       host backup [--to <directory>] [--keep <n>]
                     copy the store, attachments and settings, never a login, into a new directory of <directory>
                     (<home>/backups), open the copy, and keep the newest <n> (7)
       host scratch --accounts <ref>[,<ref>...] [--works <n>]
                     serve this code on a temporary home and repository, with only these Accounts of the Host home and
                     at most <n> Works, and remove both when stopped
`
const PROFILE = resolve(import.meta.dirname, '..', 'cordis.yml')
/** A Host that cannot finish stopping in this long exits anyway; the Attempt it leaves is marked lost by the next Host that serves. */
const STOP_LIMIT_MS = 10_000

/** The directory the code runs from, symlinks resolved: a checkout, or `<home>/releases/<commit>`. */
const ROOT = realpathSync(resolve(import.meta.dirname, '..', '..', '..'))

const args = process.argv.slice(2)
const command = args[0]
const to = args[1] === '--to' ? args[2] : undefined
/** What `scratch` was asked for; undefined when it was asked wrongly. */
const trial = (() => {
  if (command !== 'scratch') return undefined
  try {
    const { values } = parseArgs({ args: args.slice(1), options: { accounts: { type: 'string' }, works: { type: 'string' } } })
    const accounts = values.accounts?.split(',') ?? []
    if (accounts.length === 0 || accounts.includes('') || (values.works !== undefined && !/^[1-9]\d*$/.test(values.works))) return undefined
    return { accounts, works: values.works === undefined ? Infinity : Number(values.works) }
  } catch {
    return undefined
  }
})()
/** What `backup` was asked for; undefined when it was asked wrongly. */
const copying = (() => {
  if (command !== 'backup') return undefined
  try {
    const { values } = parseArgs({ args: args.slice(1), options: { to: { type: 'string' }, keep: { type: 'string', default: '7' } } })
    return values.to === '' || !/^[1-9]\d*$/.test(values.keep)
      ? undefined
      : { ...(values.to === undefined ? {} : { to: values.to }), keep: Number(values.keep) }
  } catch {
    return undefined
  }
})()
const shaped =
  command === 'backup'
    ? copying !== undefined
    : command === 'scratch'
      ? trial !== undefined
      : command === 'update'
        ? args.length === 1 || (args.length === 3 && Boolean(to))
        : args.length === 1
if (!shaped || (command !== 'check' && command !== 'serve' && command !== 'unit' && command !== 'update' && command !== 'scratch' && command !== 'backup')) {
  process.stderr.write(USAGE)
  process.exit(2)
}
if (command === 'unit') {
  // Under `sudo`, say: the list would name root, and the Host and its Workers would run as root.
  if (process.platform === 'darwin' && process.geteuid?.() === 0) {
    process.stderr.write(
      'host unit: run as root, this would print a property list that runs the Host and its Workers as root; run it as the user the Host is for, without sudo\n',
    )
    process.exit(2)
  }
  const canonical = hostHome()
  // A home that does not exist yet holds no release.
  const real = (() => {
    try {
      return realpathSync(canonical)
    } catch {
      return canonical
    }
  })()
  const launcher = unitLauncher(real, ROOT, import.meta.filename)
  // The default Host home needs no line.
  const input = { node: process.execPath, launcher, path: process.env.PATH ?? '', ...(process.env.SYSTEM_HOME ? { home: canonical } : {}) }
  try {
    // Unlike `process.stdout`, this writes all of it or throws, as when the output is a file on a full disk.
    writeFileSync(1, process.platform === 'darwin' ? plistText({ ...input, user: userInfo().username, logs: join(canonical, 'logs') }) : unitText(input))
  } catch (error) {
    process.stderr.write(`host unit: the unit was not written whole (${(error as Error).message}); do not put it in the place of one that works\n`)
    process.exit(1)
  }
  process.exit(0)
}
/** The real path of the Host home, closed to other users, or the end of this process with the reason. */
function closedHome(): string {
  const say = (line: string) => process.stderr.write(`host: ${line}\n`)
  try {
    return openHome(hostHome(), say)
  } catch (error) {
    say((error as Error).message)
    process.exit(1)
  }
}

/** End a command that failed: an expected failure by its message alone, any other error with its stack. Exit 3 says that a lock is held. */
function fail(error: unknown): never {
  const known = [LockHeld, UpdateFailed, BackupFailed, ScratchRefused].some((kind) => error instanceof kind)
  process.stderr.write(`host ${command}: ${known ? (error as Error).message : ((error as Error).stack ?? String(error))}\n`)
  process.exit(error instanceof LockHeld ? 3 : 1)
}

if (command === 'update') {
  const target = closedHome()
  try {
    process.stdout.write(`${JSON.stringify(await update({ home: target, root: ROOT, to }))}\n`)
    process.exit(0)
  } catch (error) {
    fail(error)
  }
}

if (copying) {
  try {
    process.stdout.write(
      `${JSON.stringify(await backupHome({ home: hostHome(), root: ROOT, ...copying, say: (line) => process.stderr.write(`host backup: ${line}\n`) }))}\n`,
    )
    process.exit(0)
  } catch (error) {
    fail(error)
  }
}

// Every command of an Attempt and of a Check runs in a process namespace of its own, so a Host that cannot make one does not start.
try {
  await probeNamespace()
} catch (error) {
  process.stderr.write(`host: ${(error as Error).message}. ${namespaceRemedy}\n`)
  process.exit(1)
}

let scratch: Scratch | undefined
/** What stops a Host. SIGHUP, of a terminal that is closed, only a scratch Host: it would leave its home. */
const STOPS: NodeJS.Signals[] = trial ? ['SIGTERM', 'SIGINT', 'SIGHUP'] : ['SIGTERM', 'SIGINT']
const interrupted = () => process.exit(1)
if (trial) {
  try {
    scratch = await prepareScratch(hostHome(), PROFILE, trial.accounts)
  } catch (error) {
    fail(error)
  }
  // Whatever ends this process, a failed boot included, takes the scratch home with it.
  process.on('exit', scratch.remove)
  for (const signal of STOPS) process.on(signal, interrupted)
  process.env.SYSTEM_HOME = scratch.home
}

// Never DSH's default home, which another DSH installation may own.
const home = hostHome()
closedHome()
// DSH's plugins place their files through DSH_HOME. One inherited from the environment is never the Host home.
process.env.DSH_HOME = home
// The loader of DSH's native modules then loads each from the release itself, not from a copy in the temporary directory.
// A Worker and a Check are given a list of variables that does not have this one, and only that loader reads it.
process.env.NARB_DISABLE_NATIVE_CACHE = '1'

// One Host per home: a second boot would open the same store and take a running Attempt for a lost one.
const taken = command === 'check' ? acquireLock(home, 'Host check').then(() => acquireLock(home, 'Host')) : acquireToServe(home)
const lock = await taken.catch((error: unknown) => {
  if (!(error instanceof LockHeld)) throw error
  const checked = error.lock === 'Host check'
  process.stderr.write(
    `host: ${error.message}; ${checked ? 'it holds the home until its boot has ended, so try again then' : 'ask it with: system host.status'}\n`,
  )
  // The unit does not start a Host again after 3. A check soon ends, and then a Host can serve.
  process.exit(checked && command !== 'check' ? 1 : 3)
})

// The operator's own settings: a list of patches over the Profile, in DSH's patch format. Absent is fine; unreadable stops the boot.
const overrides = scratch?.patches ?? loadOptionalPatches(NAME, join(home, 'cordis.patch.yml')) ?? []
const written = structuredClone(overrides)
const ctx = await boot(NAME, PROFILE, overrides)
const report = readiness(ctx.get('loader') as LoaderView | undefined)

if (command === 'check') {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  await ctx.fiber.dispose()
  process.exit(report.ready ? 0 : 1)
}

if (!report.ready) {
  process.stderr.write(`host: not ready, so it does not serve: ${JSON.stringify(report.rows.filter((row) => row.state === 'not mounted'))}\n`)
  await ctx.fiber.dispose()
  process.exit(1)
}
// Every Worker is mounted before a step fails for want of one, and before an overdue Schedule or a Topic asks admission.
ctx.work.rowsMounted()
ctx.get('schedule')?.start()
ctx.get('researchFlow')?.start(approvedLists(home, ROOT, ctx.work, () => mountedOf(ctx)('tasks')))
// What runs beside the Host too: `check` above, the trial of an update among them, starts no page and no MCP server.
for (const service of ['dashboard', 'mcpAccess']) (ctx.get(service) as Beside | undefined)?.start()
// A scratch Host has no settings file to follow: it keeps what it booted with.
const settings = scratch ? undefined : followSettings(ctx, PROFILE, join(home, 'cordis.patch.yml'), overrides, written)
const settingsStatus = settings?.status ?? (() => ({ pendingRestart: [] }))
const answers = handlers(ctx, ROOT, settingsStatus)
const operations = trial ? limitWorks(answers, trial.works) : answers
const path = socketPath(home)
// A scratch Host has no settings file, so it lists no machine.
const machines = {
  handlers: operations,
  lists: listReads(ctx, ROOT, settingsStatus),
  work: ctx.work,
  tasks: () => mountedOf(ctx)('tasks'),
  requireGoal: goals(ctx),
  home,
  root: ROOT,
  config: () => (scratch ? { machines: undefined, mcp: undefined } : configNow(ctx, PROFILE, join(home, 'cordis.patch.yml'), 'machines', 'mcp')),
}
const lastUse = await openLastUse(ctx.storageDomain)
const served = await serve(path, async (name, params, signal, machine) => {
  const answer = await perform(machine === undefined ? operations : handlersFor(machine, name, machines), name, params, signal)
  lastUse.keep(name)
  return answer
})
if (command === 'serve') keepAwake()
let stopping = false
async function stop(): Promise<void> {
  if (stopping) return
  stopping = true
  // In the turn of the signal: it may reach the git children too (Ctrl-C does), and the calls below may take seconds.
  ctx.work.holdMoves()
  setTimeout(() => process.exit(1), STOP_LIMIT_MS).unref()
  await settings?.stop()
  const askingStopped = [ctx.get('schedule')?.stop(), ctx.get('researchFlow')?.stop()]
  await served.close()
  await lastUse.close()
  await Promise.all(askingStopped)
  // The running Attempt is cancelled and its outcome recorded before the rows it uses go away.
  await ctx.work.stop()
  await ctx.fiber.dispose()
  await lock.release()
  process.exit(0)
}
for (const signal of STOPS) {
  process.on(signal, () => void stop())
  process.off(signal, interrupted)
}
// Only now, with the handlers in place: a program that waits for this line may end the Host at once.
process.stdout.write(
  `${JSON.stringify({ listening: path, pid: process.pid, ...(scratch ? { home, repository: scratch.repository, attempts: scratch.attempts } : {}) })}\n`,
)
