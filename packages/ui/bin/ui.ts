#!/usr/bin/env node
/**
 * The dashboard, on 127.0.0.1 only. Without a command it reads the Host of `SYSTEM_HOME` (default `~/.system`) through
 * its socket; with one after `--`, through that command, which speaks MCP on stdio. `--names` is the operator's file of
 * what to call each Account.
 */
import type { AddressInfo } from 'node:net'
import { parseArgs } from 'node:util'
import { hostHome } from '@system/api/socket'
import { commandSession, hostSession } from '../src/read.ts'
import { createUi } from '../src/server.ts'

const PORT = 8787

function options(argv: string[]): { port: number; allow?: string; names?: string; command?: [string, ...string[]] } {
  const end = argv.indexOf('--')
  try {
    const { values } = parseArgs({ args: end < 0 ? argv : argv.slice(0, end), options: { port: { type: 'string' }, allow: { type: 'string' }, names: { type: 'string' } } })
    const { port = String(PORT), allow, names } = values
    if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('a port is a number from 0 to 65535')
    if (allow === '') throw new Error('--allow needs a login')
    if (names === '') throw new Error('--names needs a file')
    const command = end < 0 ? undefined : argv.slice(end + 1)
    if (command && !command[0]) throw new Error('give a command after --')
    return { port: Number(port), ...(allow === undefined ? {} : { allow }), ...(names === undefined ? {} : { names }), ...(command ? { command: command as [string, ...string[]] } : {}) }
  } catch (error) {
    process.stderr.write(`ui: ${(error as Error).message}\nusage: node packages/ui/bin/ui.ts [--port <n>] [--allow <login>] [--names <file>] [-- <command> ...]\n`)
    process.exit(2)
  }
}

const { port, allow, names, command } = options(process.argv.slice(2))
const server = createUi({ open: command ? () => commandSession(command) : () => hostSession(hostHome()), ...(allow === undefined ? {} : { allow }), ...(names === undefined ? {} : { names }) })
server.on('error', (error) => {
  process.stderr.write(`ui: ${error.message}\n`)
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => process.stdout.write(`ui: http://127.0.0.1:${(server.address() as AddressInfo).port}/\n`))
