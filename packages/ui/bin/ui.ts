#!/usr/bin/env node
/**
 * The dashboard, on 127.0.0.1 only, or with `--socket` on a Unix socket that only its owner can open. Without a command
 * it reads the Host of `SYSTEM_HOME` (default `~/.system`) through its socket; with one after `--`, through that command,
 * which speaks MCP on stdio. `--names` is the operator's file of what to call each Account, and `--approve` the one of the
 * command that reads and merges a pull request. The login of `--allow` can come in `SYSTEM_UI_ALLOW` instead, which no
 * other user of the machine can read, as they can the arguments. The row of the Profile gives that command in
 * `SYSTEM_UI_APPROVE` in place of a file; it then gets `HOME`, `PATH` and `SYSTEM_HOME` and no other variable. Started
 * with a channel to the process that started it, as the row of the Profile does, it ends when that channel does.
 * `--approve` needs `--socket` and `--allow`: by hand, the address of a port can stay when the page has ended, and another
 * user of the machine then serve a page of the same origin. `SYSTEM_UI_APPROVE` is read only with a channel, and with a
 * port it needs Linux; the row gives it only with `serve`.
 * With `SYSTEM_UI_PATH`, which the row gives with `serve` and which is read only with a channel, the port answers only
 * what is asked under that path.
 * `--changelog` names the repository whose releases the page tells, which `bin/changelog.ts` reads with `gh`; as a command of
 * the row it gets the same three variables.
 * `--schedules` needs `--socket` and `--allow` in the same way; on a port it is taken only with a channel.
 */
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hostHome } from '@system/api/socket'
import { approvals, readSetup, type Setup, type Watch } from '../src/approve-button.ts'
import { changelogs, CHANGELOG_REPOSITORY } from '../src/changelog-read.ts'
import { listenOn } from '../src/listen.ts'
import { commandSession, hostSession } from '../src/read.ts'
import { createSchedules } from '../src/schedules.ts'
import { createUi } from '../src/server.ts'

const PORT = 8787
const CHANGELOG = join(import.meta.dirname, 'changelog.ts')

/** What a command of the row runs with, and no other variable, so that neither the login nor anything else reaches it. */
const rowEnv = () => Object.fromEntries(['HOME', 'PATH', 'SYSTEM_HOME'].flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])))

function options(argv: string[]): {
  schedules?: boolean
  port: number
  socket?: string
  allow?: string
  names?: string
  approve?: Setup
  changelog?: string
  command?: [string, ...string[]]
} {
  const end = argv.indexOf('--')
  try {
    const { values } = parseArgs({
      args: end < 0 ? argv : argv.slice(0, end),
      options: {
        port: { type: 'string' },
        socket: { type: 'string' },
        allow: { type: 'string' },
        names: { type: 'string' },
        approve: { type: 'string' },
        changelog: { type: 'string' },
        schedules: { type: 'boolean' },
      },
    })
    const { port = String(PORT), socket, allow = process.env.SYSTEM_UI_ALLOW, names, approve: file, changelog } = values
    if (socket !== undefined && values.port !== undefined) throw new Error('give --socket or --port, not both')
    if (socket === '') throw new Error('--socket needs a path')
    if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('a port is a number from 0 to 65535')
    if (allow === '') throw new Error('--allow needs a login')
    // Over a socket `tailscale serve` sends `Host: localhost`, and no login for a tagged device or a visitor of Funnel.
    if (socket !== undefined && allow === undefined)
      throw new Error('--socket needs --allow: over it, a request with no login cannot be told from one of this machine')
    if (names === '') throw new Error('--names needs a file')
    if (file === '') throw new Error('--approve needs a file')
    if (changelog !== undefined && !CHANGELOG_REPOSITORY.test(changelog)) throw new Error('--changelog is a text of the form owner/name')
    // A proxy to a port can stay when the page has ended, and then serve the page of whoever listens there.
    if (file !== undefined && socket === undefined)
      throw new Error('--approve needs --socket and --allow: the address of a port can stay when the page has ended, for another user to serve')
    const given = file === undefined && process.send ? process.env.SYSTEM_UI_APPROVE : undefined
    // Over a socket, which needs `--allow`, or on a port of Linux, which `--allow` guards, only this user sends the login.
    if (given !== undefined && (allow === undefined || (socket === undefined && process.platform !== 'linux')))
      throw new Error('the command of the row needs --allow, and --socket or a port on Linux: on any other port any process of the machine can send the login')
    let approve: Setup | undefined
    try {
      approve = file !== undefined ? readSetup(file) : given === undefined ? undefined : { ...(JSON.parse(given) as Setup), env: rowEnv() }
    } catch (error) {
      throw new Error(`the file of --approve is refused: ${(error as Error).message}`)
    }
    const command = end < 0 ? undefined : argv.slice(end + 1)
    if (command && !command[0]) throw new Error('give a command after --')
    // Over another machine's command the settings file is not there, and without a login nothing is written.
    if (values.schedules && allow === undefined) throw new Error('--schedules needs --allow')
    if (values.schedules && command) throw new Error('--schedules edits the settings of this machine, so it takes no command after --')
    // As for `--approve`. The row, which has a channel, gives it on a port only with `serve`, whose address goes with the page.
    if (values.schedules && socket === undefined && !process.send)
      throw new Error('--schedules needs --socket and --allow: the address of a port can stay when the page has ended, for another user to serve')
    return {
      ...(values.schedules ? { schedules: true } : {}),
      port: Number(port),
      ...(socket === undefined ? {} : { socket: resolve(socket) }),
      ...(allow === undefined ? {} : { allow }),
      ...(names === undefined ? {} : { names }),
      ...(approve ? { approve } : {}),
      ...(changelog === undefined ? {} : { changelog }),
      ...(command ? { command: command as [string, ...string[]] } : {}),
    }
  } catch (error) {
    process.stderr.write(
      `ui: ${(error as Error).message}\nusage: node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [--changelog <owner/name>] [--schedules] [-- <command> ...]\n`,
    )
    process.exit(2)
  }
}

const { port, socket, allow, names, approve, changelog, command, schedules } = options(process.argv.slice(2))
const editing = schedules ? createSchedules(hostHome()) : undefined
// The row is told of each command, so that it can end one that this process did not live to end.
const watch: Watch = (group, running) => void (process.connected && process.send!({ group, running }, () => {}))
const approving = approve && approvals(approve, { watch, file: join(hostHome(), 'ui', 'approvals.json') })
const telling =
  changelog === undefined
    ? undefined
    : changelogs({ repository: changelog, command: [process.execPath, CHANGELOG, changelog], ...(process.send ? { env: rowEnv() } : {}) }, { watch })
/** Each command leads a group of its own, so neither a signal to this process nor its end reaches it. */
const stopAll = () => Promise.all([approving?.stop(), telling?.stop()])
// However the process that started this one ends, a kill included, the channel closes.
if (process.send)
  process.on('disconnect', async () => {
    await stopAll()
    process.exit(0)
  })
// The row's, and only for a port: a request without it did not come through the address the row serves.
const path = socket === undefined && process.send ? process.env.SYSTEM_UI_PATH : undefined
const server = createUi({
  ...(path === undefined ? {} : { path }),
  open: command ? () => commandSession(command) : () => hostSession(hostHome()),
  ...(allow === undefined ? {} : { allow }),
  ...(names === undefined ? {} : { names }),
  ...(approving ? { approve: approving } : {}),
  ...(telling ? { changelog: telling } : {}),
  ...(editing ? { schedules: editing } : {}),
})
if (approving || telling) {
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
  const stop = async (signal: NodeJS.Signals) => {
    await stopAll()
    for (const one of signals) process.removeListener(one, stop)
    process.kill(process.pid, signal)
  }
  for (const one of signals) process.on(one, stop)
}
const fail = async (error: Error) => {
  process.stderr.write(`ui: ${error.message}\n`)
  await stopAll()
  process.exit(1)
}
/** Only a page that listens goes on with the approvals that it kept. */
const listens = (address: string) => {
  process.stdout.write(`ui: ${address}\n`)
  approving?.start()
}
if (socket === undefined) {
  server.on('error', fail)
  server.listen(port, '127.0.0.1', () => listens(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`))
} else {
  await listenOn(server, socket).then(() => listens(`unix:${socket}`), fail)
  server.on('error', fail)
}
