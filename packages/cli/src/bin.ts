#!/usr/bin/env node
// The `system` entry (`bin` of this package's package.json; ADR-0004 decision 2): `system init` creates or refreshes
// the `system` DSH profile (and, on Linux, the Host's user unit); `update` moves the install
// to the newest checked commit of `main` (@system/install's update.mjs); `host` and
// `doctor` run `dsh --profile system "$@"`, and every other command is a thin
// client of the Host (client.ts). Run as `node <this file>`: the executable bit is not needed.
//
// Under a Node older than 24.9 this file still has to load, to pick the newer Node: it statically imports only plain-JavaScript
// modules of @system/install (service.mjs), and loads everything else after the choice.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MIN_NODE, hostCommand, installEntry, installRoot, nodeChoice, supervise } from '@system/install/service'
import { remoteUrl } from './remote-url.ts'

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

  --wait <minutes>   how long no Host may answer after the switch (default 75); an old Host
                      still draining its attempts restarts the count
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
// `--version` and `-V`: the release's version, and its commit when it is a release of an install (`releases/<commit>`); no Host, no DSH.
if (process.argv.length === 3 && (process.argv[2] === '--version' || process.argv[2] === '-V')) {
  const { version } = JSON.parse(readFileSync(join(repo, 'packages', 'cli', 'package.json'), 'utf8')) as { version: string }
  const commit = basename(dirname(repo)) === 'releases' ? ` ${basename(repo)}` : ''
  process.stdout.write(`${version}${commit}\n`)
  process.exit(0)
}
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
  await Promise.all(
    [process.stdout, process.stderr].map(
      (stream) =>
        new Promise<void>((done) => {
          stream.write('', () => done())
        }),
    ),
  )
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
    const onTerm = (): void => {
      child.kill('SIGTERM')
    }
    // At a terminal, Ctrl-C reaches the child itself, and a second one from here would force its exit.
    const onInt = (): void => {
      if (!process.stdin.isTTY) child.kill('SIGINT')
    }
    child.on('exit', (code, signal) => {
      process.off('SIGTERM', onTerm)
      process.off('SIGINT', onInt)
      done(code ?? 128 + (signal ? (constants.signals[signal] ?? 0) : 0))
    })
    process.on('SIGTERM', onTerm)
    process.on('SIGINT', onInt)
  })
}

const nodes = join(homedir(), '.nvm', 'versions', 'node')
const choice = nodeChoice(process.versions.node, existsSync(nodes) ? readdirSync(nodes) : [])
if (choice.use === 'none')
  fail(`DSH 0.2.2-rc.5 needs Node >=${MIN_NODE}; this is ${process.version} and no Node 24 of that version is under ${nodes}: run \`nvm install 24\``)
if (choice.use === 'other') await finish(await run(join(nodes, choice.version, 'bin', 'node'), [self, ...process.argv.slice(2)], process.env))
if (!existsSync(dshBin)) fail(`DSH is not installed at ${dshBin}: run \`corepack pnpm install\` in ${repo}`)
if (
  !existsSync(join(repo, 'packages', 'cli', 'lib', 'row.js')) ||
  !existsSync(join(repo, 'packages', 'cli', 'lib', 'client.js')) ||
  !existsSync(join(repo, 'packages', 'schedule', 'lib', 'index.js'))
)
  fail(`the System app is not built: run \`corepack pnpm build\` in ${repo}`)

/** Every command but `init`, `update`, `host` and `doctor` goes to the Host; a leading flag is for DSH. */
const thin = (args: string[]): boolean => args.length > 0 && !args[0]!.startsWith('-') && !['host', 'doctor'].includes(args[0]!)

function dsh(args: string[]): Promise<number> {
  // `dsh plugin` runs pnpm from PATH: use the workspace's pinned copy.
  const path = [join(repo, 'node_modules', '.bin'), process.env.PATH].filter(Boolean).join(':')
  return run(process.execPath, [dshBin, ...args], { ...process.env, DSH_HOME: home, PATH: path })
}

/** What `@system/install` needs to know of where this code runs from. */
const context = { repo, install, entry, home }

/** Run a body of `@system/install`; an Error it throws is a message of `system`, not a crash. */
async function installing(body: () => Promise<number>): Promise<number> {
  try {
    return await body()
  } catch (error) {
    return fail((error as Error).message)
  }
}

/** `system init`: the profile, the launcher, the Host's user unit and the Schedule units (`initInstall` of @system/install). */
async function init(args: string[]): Promise<void> {
  const { initInstall } = await import('@system/install')
  // `@system/install` sits below `@system/schedule`, so the Schedule reader is handed in.
  const { readSchedule } = await import('@system/schedule')
  const status = await installing(() => initInstall({ ...context, args, profile: PROFILE, dsh, readSchedule }))
  if (status !== 0) process.exitCode = status
}

const args = process.argv.slice(2)
if (args[0] === 'init') await init(args.slice(1))
else if (args[0] === 'update' && args[1] === '--finish-pending')
  await finish(await installing(async () => (await import('@system/install')).finishPendingCheck(context)))
else if (args[0] === 'update')
  await finish(await installing(async () => (await import('@system/install')).runUpdate(context, args.slice(1), () => remoteUrl(repo).catch(() => ''))))
else if (thin(args)) {
  // The Host's thin client does not boot DSH: no profile is needed to ask a Host.
  const { main } = await import('./client.ts')
  // The MCP server is `@system/mcp`'s; the client takes it only for `system mcp`, so `system --help` and every other command do not load it.
  // It replaces itself with the release `current` points to when that moves (ADR-0035); SYSTEM_MCP_POLL_MS is how often an idle server looks.
  const mcp = args[0] === 'mcp' ? await import('@system/mcp') : undefined
  const pollMs = Number(process.env.SYSTEM_MCP_POLL_MS) || undefined
  const runMcp = mcp && ((a: string[], h: string, open: Parameters<typeof mcp.runMcp>[2]) => mcp.runMcp(a, h, open, { install, ...(pollMs ? { pollMs } : {}) }))
  // `system items carry` is the program's own extension over `@system/schedule`, loaded here and not by `client.ts` so that `client.ts` loads without it.
  const { itemsCommand } = await import('./items-command.ts')
  await finish(await main(args, home, runMcp, [itemsCommand]))
} else {
  if (!existsSync(join(profileDir, 'package.json'))) fail(`no ${PROFILE} profile under ${home}/profiles: run \`system init\` first`)
  if (hostCommand(args) && args.includes('--supervise')) {
    // The development setup, without systemd: stay small, and run the Host again after it stopped for new code.
    let stopped = false
    for (const signal of ['SIGTERM', 'SIGINT'] as const)
      process.on(signal, () => {
        stopped = true
      })
    const inner = args.filter((arg) => arg !== '--supervise')
    // Each run starts the entry of the install afresh, so after an upgrade it runs the code `current` points to now.
    await finish(
      await supervise({
        run: () => run(process.execPath, [entry, ...inner], process.env),
        stopped: () => stopped,
        log: (line) => process.stderr.write(`system host: ${line}\n`),
      }),
    )
  }
  await finish(await dsh(['--profile', PROFILE, ...args]))
}
