#!/usr/bin/env node
/**
 * The dashboard, on 127.0.0.1 only, or with `--socket` on a Unix socket that only its owner can open. Without a command
 * it reads the Host of `SYSTEM_HOME` (default `~/.system`) through its socket; with one after `--`, through that command,
 * which speaks MCP on stdio. `--names` is the operator's file of what to call each Account. The login of `--allow` can come
 * in `SYSTEM_UI_ALLOW` instead, which no other user of the machine can read, as they can the arguments. Started with a
 * channel to the process that started it, as the row of the Profile does, it ends when that channel does.
 * With `SYSTEM_UI_PATH`, which the row gives with `serve` and which is read only with a channel, the port answers only
 * what is asked under that path.
 * `--schedules` shows the Schedules and Questions of the Host home, and needs `--socket` and `--allow`: by hand, the address of a port can stay when the page has ended, and another
 * user of the machine then serve a page of the same origin. On a port it is taken only with a channel.
 * `--logins` lets the page store the login of a website Account, and needs what `--schedules` needs.
 * `--approve` is taken with any value, said to be ignored, and does nothing.
 */
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hostHome } from '@system/api/socket'
import { listenOn } from '../src/listen.ts'
import { commandSession, hostSession } from '../src/read.ts'
import { createSchedules } from '../src/schedules.ts'
import { createUi } from '../src/server.ts'

const PORT = 8787

function options(argv: string[]): {
  schedules?: boolean
  logins?: boolean
  port: number
  socket?: string
  allow?: string
  names?: string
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
        schedules: { type: 'boolean' },
        logins: { type: 'boolean' },
      },
    })
    const { port = String(PORT), socket, allow = process.env.SYSTEM_UI_ALLOW, names, approve } = values
    if (socket !== undefined && values.port !== undefined) throw new Error('give --socket or --port, not both')
    if (socket === '') throw new Error('--socket needs a path')
    if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('a port is a number from 0 to 65535')
    if (allow === '') throw new Error('--allow needs a login')
    // Over a socket `tailscale serve` sends `Host: localhost`, and no login for a tagged device or a visitor of Funnel.
    if (socket !== undefined && allow === undefined)
      throw new Error('--socket needs --allow: over it, a request with no login cannot be told from one of this machine')
    if (names === '') throw new Error('--names needs a file')
    const command = end < 0 ? undefined : argv.slice(end + 1)
    if (command && !command[0]) throw new Error('give a command after --')
    // Over another machine's command the Host home is not there, and without a login anybody of this machine could ask.
    for (const option of ['schedules', 'logins'] as const) {
      if (!values[option]) continue
      if (allow === undefined) throw new Error(`--${option} needs --allow`)
      if (command) throw new Error(`--${option} is for the Host home of this machine, so it takes no command after --`)
      // A proxy to a port can stay when the page has ended, and then serve the page of whoever listens there. The row, which has a channel, gives it on a port only with `serve`, whose address goes with the page.
      if (socket === undefined && !process.send)
        throw new Error(`--${option} needs --socket and --allow: the address of a port can stay when the page has ended, for another user to serve`)
    }
    if (approve !== undefined)
      process.stderr.write('ui: --approve is ignored: the dashboard merges no pull request, and an approval kept in ui/approvals.json is not carried out\n')
    return {
      ...(values.schedules ? { schedules: true } : {}),
      ...(values.logins ? { logins: true } : {}),
      port: Number(port),
      ...(socket === undefined ? {} : { socket: resolve(socket) }),
      ...(allow === undefined ? {} : { allow }),
      ...(names === undefined ? {} : { names }),
      ...(command ? { command: command as [string, ...string[]] } : {}),
    }
  } catch (error) {
    process.stderr.write(
      `ui: ${(error as Error).message}\nusage: node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--schedules] [--logins] [-- <command> ...]\n`,
    )
    process.exit(2)
  }
}

const { port, socket, allow, names, command, schedules, logins } = options(process.argv.slice(2))
const shown = schedules ? createSchedules(hostHome()) : undefined
// Loaded only for this: it brings the code of the websites.
const signing = logins ? (await import('../src/logins.ts')).createLogins(hostHome()) : undefined
// What a page that was killed in a check left behind.
await signing?.stop()
/** A check of a login leads a group of its own, so neither a signal to this process nor its end reaches it, and has the login on disk until it ends. */
const stopAll = async () => void (await signing?.stop())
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
  ...(shown ? { schedules: shown } : {}),
  ...(signing ? { logins: signing } : {}),
})
if (signing) {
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
const listens = (address: string) => void process.stdout.write(`ui: ${address}\n`)
if (socket === undefined) {
  server.on('error', fail)
  server.listen(port, '127.0.0.1', () => listens(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`))
} else {
  await listenOn(server, socket).then(() => listens(`unix:${socket}`), fail)
  server.on('error', fail)
}
