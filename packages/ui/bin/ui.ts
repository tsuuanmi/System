#!/usr/bin/env node
/**
 * The dashboard, on 127.0.0.1 only, or with `--socket` on a Unix socket that only its owner can open. Without a command
 * it reads the Host of `SYSTEM_HOME` (default `~/.system`) through its socket; with one after `--`, through that command,
 * which speaks MCP on stdio. `--names` is the operator's file of what to call each Account, and `--approve` the one of the
 * command that reads and merges a pull request. The login of `--allow` can come in `SYSTEM_UI_ALLOW` instead, which no
 * other user of the machine can read, as they can the arguments. Started with a channel to the process that started it,
 * as the row of the Profile does, it ends when that channel does.
 */
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hostHome } from '@system/api/socket'
import { approvals, readSetup, type Setup } from '../src/approve-button.ts'
import { listenOn } from '../src/listen.ts'
import { commandSession, hostSession } from '../src/read.ts'
import { createUi } from '../src/server.ts'

const PORT = 8787

function options(argv: string[]): { port: number; socket?: string; allow?: string; names?: string; approve?: Setup; command?: [string, ...string[]] } {
  const end = argv.indexOf('--')
  try {
    const { values } = parseArgs({ args: end < 0 ? argv : argv.slice(0, end), options: { port: { type: 'string' }, socket: { type: 'string' }, allow: { type: 'string' }, names: { type: 'string' }, approve: { type: 'string' } } })
    const { port = String(PORT), socket, allow = process.env.SYSTEM_UI_ALLOW, names, approve: file } = values
    if (socket !== undefined && values.port !== undefined) throw new Error('give --socket or --port, not both')
    if (socket === '') throw new Error('--socket needs a path')
    if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('a port is a number from 0 to 65535')
    if (allow === '') throw new Error('--allow needs a login')
    // Over a socket `tailscale serve` sends `Host: localhost`, and no login for a tagged device or a visitor of Funnel.
    if (socket !== undefined && allow === undefined) throw new Error('--socket needs --allow: over it, a request with no login cannot be told from one of this machine')
    if (names === '') throw new Error('--names needs a file')
    if (file === '') throw new Error('--approve needs a file')
    // Only over a socket is the login one that Tailscale proved, and `--socket` needs `--allow`.
    if (file !== undefined && socket === undefined) throw new Error('--approve needs --socket and --allow: on a port any process of the machine can send the login')
    let approve: Setup | undefined
    try {
      approve = file === undefined ? undefined : readSetup(file)
    } catch (error) {
      throw new Error(`the file of --approve is refused: ${(error as Error).message}`)
    }
    const command = end < 0 ? undefined : argv.slice(end + 1)
    if (command && !command[0]) throw new Error('give a command after --')
    return { port: Number(port), ...(socket === undefined ? {} : { socket: resolve(socket) }), ...(allow === undefined ? {} : { allow }), ...(names === undefined ? {} : { names }), ...(approve ? { approve } : {}), ...(command ? { command: command as [string, ...string[]] } : {}) }
  } catch (error) {
    process.stderr.write(`ui: ${(error as Error).message}\nusage: node packages/ui/bin/ui.ts [--port <n> | --socket <path>] [--allow <login>] [--names <file>] [--approve <file>] [-- <command> ...]\n`)
    process.exit(2)
  }
}

const { port, socket, allow, names, approve, command } = options(process.argv.slice(2))
const approving = approve && approvals(approve)
// However the process that started this one ends, a kill included, the channel closes.
if (process.send) process.on('disconnect', async () => {
  await approving?.stop()
  process.exit(0)
})
const server = createUi({ open: command ? () => commandSession(command) : () => hostSession(hostHome()), ...(allow === undefined ? {} : { allow }), ...(names === undefined ? {} : { names }), ...(approving ? { approve: approving } : {}) })
if (approving) {
  // The command leads a group of its own, so a signal to this process does not reach it.
  const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
  const stop = async (signal: NodeJS.Signals) => {
    await approving.stop()
    for (const one of signals) process.removeListener(one, stop)
    process.kill(process.pid, signal)
  }
  for (const one of signals) process.on(one, stop)
}
// A command leads a group of its own, so it would go on after this process.
const fail = async (error: Error) => {
  process.stderr.write(`ui: ${error.message}\n`)
  await approving?.stop()
  process.exit(1)
}
if (socket === undefined) {
  server.on('error', fail)
  server.listen(port, '127.0.0.1', () => process.stdout.write(`ui: http://127.0.0.1:${(server.address() as AddressInfo).port}/\n`))
} else {
  await listenOn(server, socket).then(() => process.stdout.write(`ui: unix:${socket}\n`), fail)
  server.on('error', fail)
}
