#!/usr/bin/env node
/**
 * The Host launcher. It boots the Profile, the Cordis configuration file beside this package, in this process: DSH's boot
 * library starts Cordis, mounts the Loader on the file and waits for the rows. `check` reports the rows and exits;
 * `serve` keeps the Host running and answers callers on a socket in the Host home. `unit` boots nothing: it prints the
 * systemd unit that runs `serve` from this checkout.
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { boot, loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { perform } from '@system/api'
import { hostHome, serve, socketPath } from '@system/api/socket'
import { handlers } from '../src/handlers.ts'
import { readiness, type LoaderView } from '../src/index.ts'
import { acquireHostLock, HostRunning } from '../src/lock.ts'
import { unitText } from '../src/unit.ts'

const NAME = 'host'
const USAGE = `usage: host check    boot the Profile, print the state of every row as JSON, and exit
       host serve    boot the Profile and answer callers until stopped (SIGTERM or SIGINT)
       host unit     print the systemd user unit that runs serve from this checkout, and exit
`
const PROFILE = resolve(import.meta.dirname, '..', 'cordis.yml')
/** A Host that cannot finish stopping in this long exits anyway; the Attempt it leaves is marked lost at the next boot. */
const STOP_LIMIT_MS = 10_000

const args = process.argv.slice(2)
const command = args[0]
if (args.length !== 1 || (command !== 'check' && command !== 'serve' && command !== 'unit')) {
  process.stderr.write(USAGE)
  process.exit(2)
}
if (command === 'unit') {
  const home = process.env.SYSTEM_HOME
  process.stdout.write(unitText({ node: process.execPath, launcher: import.meta.filename, path: process.env.PATH ?? '', ...(home ? { home: resolve(home) } : {}) }))
  process.exit(0)
}

// Never DSH's default home, which another DSH installation may own.
const home = hostHome()
mkdirSync(home, { recursive: true, mode: 0o700 })
// DSH's plugins place their files through DSH_HOME. One inherited from the environment is never the Host home.
process.env.DSH_HOME = home

// One Host per home: a second boot would open the same store and take a running Attempt for a lost one.
const lock = await acquireHostLock(home).catch((error: unknown) => {
  if (!(error instanceof HostRunning)) throw error
  process.stderr.write(`host: ${error.message}; ask it with: system host.status\n`)
  process.exit(3)
})

// The operator's own settings: a list of patches over the Profile, in DSH's patch format. Absent is fine; unreadable stops the boot.
const overrides = loadOptionalPatches(NAME, join(home, 'cordis.patch.yml')) ?? []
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
const path = socketPath(home)
const served = await serve(path, (name, params) => perform(handlers(ctx), name, params))
process.stdout.write(`${JSON.stringify({ listening: path, pid: process.pid })}\n`)

let stopping = false
async function stop(): Promise<void> {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), STOP_LIMIT_MS).unref()
  await served.close()
  // The running Attempt is cancelled and its outcome recorded before the rows it uses go away.
  await ctx.work.stop()
  await ctx.fiber.dispose()
  await lock.release()
  process.exit(0)
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
