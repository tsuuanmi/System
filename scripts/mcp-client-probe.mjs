#!/usr/bin/env node
// A hand-run measurement (Items mcpappr-2, mcpprobe-1; ADR-0035, ADR-0037): what does an MCP client offer? A stdio MCP server of the
// 2026-07-28 era. For `server/discover`, every `tools/call` and every `tasks/*` it appends one JSON line to the log:
// {at, method, client: {name, version}, protocolVersion, tasks, elicitation: {form, url}}, read from the request's _meta (clientInfo,
// clientCapabilities): `tasks` is whether `io.modelcontextprotocol/tasks` is among the extensions, `elicitation` which modes are declared
// (an empty `elicitation: {}` declares form). Two tools, neither ever returns a task:
//   probe          declares execution.taskSupport optional and answers with a complete result.
//   probe_confirm  the first call returns resultType input_required with one form-mode elicitation/create and an opaque requestState:
//                  a required string enum `decision` (approve, deny) and an optional boolean `confirm` with default false, so one answer
//                  shows whether the client lets the person pick an enum value and change a boolean; the retry that carries inputResponses
//                  logs the action and content as `inputResponse`, then completes.
// Not a System entry: the client under test starts it, and no check runs it. Plain Node, no dependency.
//   claude mcp add client-probe -- node /path/to/scripts/mcp-client-probe.mjs --log /tmp/client-probe.jsonl
//   (start a session, ask it to call `probe` and `probe_confirm`, then) cat /tmp/client-probe.jsonl
// How a row of docs/operations/mcp-clients.md is read from the log: see that document.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'

const VERSION = '2026-07-28'
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities'
const INFO_KEY = 'io.modelcontextprotocol/clientInfo'
const CONFIRM_KEY = 'confirm'
const TASKS = 'io.modelcontextprotocol/tasks'

const { values } = parseArgs({ options: { log: { type: 'string' } } })
if (!values.log) {
  console.error('usage: mcp-client-probe.mjs --log <file>')
  process.exit(2)
}

const tools = [
  {
    name: 'probe',
    description: 'Does nothing; answers at once. Call it to record what the client offers.',
    inputSchema: { type: 'object', properties: {} },
    execution: { taskSupport: 'optional' },
  },
  {
    name: 'probe_confirm',
    description:
      'Asks the client one form elicitation (decision: approve or deny; confirm: boolean) through a multi round trip request; call it to record whether the client answers.',
    inputSchema: { type: 'object', properties: {} },
  },
]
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
  const logged = message.method === 'server/discover' || message.method === 'tools/call' || message.method.startsWith('tasks/')
  if (logged) {
    const info = meta[INFO_KEY] ?? {}
    const capabilities = meta[CAPABILITIES_KEY] ?? {}
    const extensions = capabilities.extensions
    const tasks = extensions !== null && typeof extensions === 'object' && TASKS in extensions
    const e = capabilities.elicitation
    const declared = e !== null && typeof e === 'object'
    const elicitation = { form: declared && ('form' in e || Object.keys(e).length === 0), url: declared && 'url' in e }
    const entry = {
      at: new Date().toISOString(),
      method: message.method,
      client: { name: info.name, version: info.version },
      protocolVersion: meta[VERSION_KEY],
      tasks,
      elicitation,
    }
    const answer = message.method === 'tools/call' && message.params?.name === 'probe_confirm' ? message.params.inputResponses?.[CONFIRM_KEY] : undefined
    if (answer !== undefined) entry.inputResponse = { action: answer.action, content: answer.content }
    appendFileSync(values.log, `${JSON.stringify(entry)}\n`)
  }
  if (message.method === 'server/discover') {
    send({
      id: message.id,
      result: {
        resultType: 'complete',
        supportedVersions: [VERSION],
        capabilities: { tools: {} },
        serverInfo: { name: 'mcp-client-probe', version: '0' },
      },
    })
  } else if (message.method === 'tools/list') send({ id: message.id, result: { resultType: 'complete', tools } })
  else if (message.method === 'tools/call' && message.params?.name === 'probe_confirm' && message.params.inputResponses?.[CONFIRM_KEY] === undefined) {
    send({
      id: message.id,
      result: {
        resultType: 'input_required',
        inputRequests: {
          [CONFIRM_KEY]: {
            method: 'elicitation/create',
            params: {
              mode: 'form',
              message: 'mcp-client-probe: confirm?',
              requestedSchema: {
                type: 'object',
                properties: {
                  decision: { type: 'string', title: 'Decision', enum: ['approve', 'deny'] },
                  confirm: { type: 'boolean', title: 'Confirm', default: false },
                },
                required: ['decision'],
              },
            },
          },
        },
        requestState: 'probe-confirm-1',
      },
    })
  } else if (message.method === 'tools/call') send({ id: message.id, result: { resultType: 'complete', content: [{ type: 'text', text: 'probe: done' }] } })
  else send({ id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } })
}
