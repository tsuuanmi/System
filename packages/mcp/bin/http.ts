#!/usr/bin/env node
/**
 * The process of the `mcp` row: the MCP server over HTTP on a free port of 127.0.0.1, for the devices and under the path
 * that the row gives by the environment. It reaches the Host through the socket in `SYSTEM_HOME`, as `mcp.ts` does, and
 * ends when the channel to the row closes, so also when the Host is killed.
 */
import type { AddressInfo } from 'node:net'
import { readOnlySession } from '@system/api'
import { hostHome, request, socketPath } from '@system/api/socket'
import { startingSkills } from '../src/extension.ts'
import { createHttp } from '../src/http.ts'
import { createServer } from '../src/index.ts'
import type { Device } from '../src/row.ts'

const { SYSTEM_MCP_PATH: path, SYSTEM_MCP_DEVICES: devices } = process.env
if (!path || !devices || !process.send) {
  process.stderr.write('mcp: the mcp row of the Host runs this\n')
  process.exit(2)
}
process.on('disconnect', () => process.exit(0))
const skills = await startingSkills()
const server = createHttp(path, JSON.parse(devices) as Device[], ({ name, mode, notes }) =>
  createServer(
    (operation, params, timeoutMs) => request(socketPath(hostHome()), operation, params, timeoutMs, mode === 'submit' ? name : readOnlySession),
    skills,
    mode,
    notes,
  ),
)
server.listen(0, '127.0.0.1', () => process.stdout.write(`mcp: http://127.0.0.1:${(server.address() as AddressInfo).port}/\n`))
