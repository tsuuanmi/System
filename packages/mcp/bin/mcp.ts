#!/usr/bin/env node
/**
 * The MCP server on stdio. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). With
 * `--read-only` it serves only what changes nothing, and with `--submit <machine>` that, `work.submit`, the two
 * operations of the work list and those that add a Project or a topic, each asked for under that machine's name; the Host is told of a read-only session too. An argument it does not know ends it with exit
 * status 2, so a mistyped flag never serves every tool.
 */
import { parseArgs } from 'node:util'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { machineName, readOnlySession } from '@system/api'
import { request, socketPath, hostHome } from '@system/api/socket'
import { createServer, type Mode } from '../src/index.ts'

function options(): { mode?: Mode; machine?: string } {
  try {
    const { values, tokens } = parseArgs({ options: { 'read-only': { type: 'boolean' }, submit: { type: 'string' } }, tokens: true })
    if (tokens.some(({ kind }) => kind === 'option-terminator')) throw new Error("Unknown argument '--'")
    const { 'read-only': readOnly, submit } = values
    if (submit === undefined) return readOnly ? { mode: 'read-only', machine: readOnlySession } : {}
    if (readOnly) throw new Error('--read-only and --submit exclude each other')
    if (!machineName.safeParse(submit).success)
      throw new Error('the name of a machine is lower-case letters and digits with single hyphens between them, at most 40 characters')
    return { mode: 'submit', machine: submit }
  } catch (error) {
    process.stderr.write(`mcp: ${(error as Error).message}\nusage: system mcp [--read-only | --submit <machine>]\n`)
    process.exit(2)
  }
}

const { mode, machine } = options()
serveStdio(() => createServer((name, params) => request(socketPath(hostHome()), name, params, undefined, machine), mode), {
  onerror: (error) => void process.stderr.write(`mcp: ${error.message}\n`),
})
