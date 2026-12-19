#!/usr/bin/env node
/** The MCP server on stdio. It reaches the Host through the socket in `SYSTEM_HOME` (default `~/.system`). */
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { request, socketPath, hostHome } from '@system/api/socket'
import { createServer } from '../src/index.ts'

serveStdio(() => createServer((name, params) => request(socketPath(hostHome()), name, params)), {
  onerror: (error) => void process.stderr.write(`mcp: ${error.message}\n`),
})
