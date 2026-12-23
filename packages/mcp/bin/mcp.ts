#!/usr/bin/env node
/**
 * The MCP server on stdio. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). With
 * `--read-only` it serves only what changes nothing. An argument it does not know ends it with exit status 2, so a
 * mistyped flag never serves every tool.
 */
import { parseArgs } from 'node:util'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { request, socketPath, hostHome } from '@system/api/socket'
import { createServer } from '../src/index.ts'

function readOnlyFlag(): boolean {
  try {
    const { values, tokens } = parseArgs({ options: { 'read-only': { type: 'boolean' } }, tokens: true })
    if (tokens.some(({ kind }) => kind === 'option-terminator')) throw new Error("Unknown argument '--'")
    return values['read-only'] ?? false
  } catch (error) {
    process.stderr.write(`mcp: ${(error as Error).message}\nusage: system mcp [--read-only]\n`)
    process.exit(2)
  }
}

const readOnly = readOnlyFlag()
serveStdio(() => createServer((name, params) => request(socketPath(hostHome()), name, params), { readOnly }), {
  onerror: (error) => void process.stderr.write(`mcp: ${error.message}\n`),
})
