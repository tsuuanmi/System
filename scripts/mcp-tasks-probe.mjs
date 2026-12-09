#!/usr/bin/env node
// A hand-run measurement (Item mcpappr-2, ADR-0035): does a client send the MCP Tasks extension on `tools/call`? An MCP server over stdio
// of the 2026-07-28 era with one tool declaring `execution.taskSupport: "optional"`. For `server/discover` and every `tools/call` it appends
// one JSON line to the log: {at, method, client: {name, version}, tasks}, where `tasks` is whether `io.modelcontextprotocol/tasks` is among the
// extensions of the request's clientCapabilities. It answers every `tools/call` with a complete result and never returns a task.
// Not a System entry: the client under test starts it, and no check runs it. Plain Node, no dependency.
//   claude mcp add tasks-probe -- node /path/to/scripts/mcp-tasks-probe.mjs --log /tmp/tasks-probe.jsonl
//   (start a session, ask it to call the `probe` tool, then) cat /tmp/tasks-probe.jsonl
// A line with "tasks":true means the client offered Tasks on that call; false means it did not.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

const VERSION = '2026-07-28'
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities'
const INFO_KEY = 'io.modelcontextprotocol/clientInfo'
const TASKS = 'io.modelcontextprotocol/tasks'

const { values } = parseArgs({ options: { log: { type: 'string' } } })
if (!values.log) {
  console.error('usage: mcp-tasks-probe.mjs --log <file>')
  process.exit(2)
}

const tool = {
  name: 'probe',
  description: 'Does nothing; answers at once. Call it to record whether the client offers MCP tasks.',
  inputSchema: { type: 'object', properties: {} },
  execution: { taskSupport: 'optional' },
}
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

for await (const line of createInterface({ input: process.stdin })) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    continue
  }
  if (message.id === undefined || typeof message.method !== 'string') continue
  const meta = message.params?._meta ?? {}
  if (meta[VERSION_KEY] === undefined) {
    send({ id: message.id, error: { code: -32022, message: 'Name the protocol version: reconnect', data: { supported: [VERSION] } } })
    continue
  }
  if (message.method === 'server/discover' || message.method === 'tools/call') {
    const info = meta[INFO_KEY] ?? {}
    const extensions = meta[CAPABILITIES_KEY]?.extensions
    const tasks = extensions !== null && typeof extensions === 'object' && TASKS in extensions
    appendFileSync(
      values.log,
      `${JSON.stringify({ at: new Date().toISOString(), method: message.method, client: { name: info.name, version: info.version }, tasks })}\n`,
    )
  }
  if (message.method === 'server/discover') {
    send({
      id: message.id,
      result: {
        resultType: 'complete',
        supportedVersions: [VERSION],
        capabilities: { tools: {} },
        serverInfo: { name: 'mcp-tasks-probe', version: '0' },
      },
    })
  } else if (message.method === 'tools/list') send({ id: message.id, result: { resultType: 'complete', tools: [tool] } })
  else if (message.method === 'tools/call') send({ id: message.id, result: { resultType: 'complete', content: [{ type: 'text', text: 'probe: done' }] } })
  else send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } })
}
