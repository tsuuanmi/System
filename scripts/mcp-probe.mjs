#!/usr/bin/env node
// The `mcp` afterInstall check of .system/checks.yaml (Item fl-6): start an MCP server over stdio, send `server/discover`
// and `tools/list` (MCP 2026 era, ADR-0034), and exit 0 only when the server lists at least one tool. Plain Node, no dependency.
//   node scripts/mcp-probe.mjs [--timeout <seconds, default 30>] -- <command> [args...]
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// The `_meta` key names of the MCP 2026 era, as the spec writes them. The version itself is not here: the probe asks with one no server supports, the server
// refuses with -32022 and names what it supports in `error.data.supported`, and the probe speaks the first of them.
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities'
const INFO_KEY = 'io.modelcontextprotocol/clientInfo'
const UNSUPPORTED_VERSION = -32022
// Not a date, so it names no real revision.
const NO_SUCH_VERSION = 'unsupported'
const meta = (version) => ({
  ...(version === undefined ? {} : { [VERSION_KEY]: version }),
  [CAPABILITIES_KEY]: {},
  [INFO_KEY]: { name: 'mcp-probe', version: '0' },
})

const argv = process.argv.slice(2)
const split = argv.indexOf('--')
const options = split < 0 ? argv : argv.slice(0, split)
const command = split < 0 ? [] : argv.slice(split + 1)
const t = options.indexOf('--timeout')
const timeout = t >= 0 ? Number(options[t + 1]) : 30
if (command.length === 0 || !(timeout > 0)) {
  console.error('usage: mcp-probe.mjs [--timeout <seconds>] -- <command> [args...]')
  process.exit(2)
}

const fail = (message) => {
  console.error(`mcp-probe: ${message}`)
  child.kill('SIGKILL')
  process.exit(1)
}
const child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] })
child.on('error', (error) => fail(`could not start ${command.join(' ')}: ${error.message}`))
child.on('exit', (code, signal) => fail(`${command.join(' ')} exited (${code ?? signal}) before answering`))
child.stdin.on('error', () => {})
const timer = setTimeout(() => fail(`timed out after ${timeout} s waiting for ${waiting}`), timeout * 1000)
const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

let waiting = 'server/discover'
let version
send({ id: 1, method: 'server/discover', params: { _meta: meta(NO_SUCH_VERSION) } })
for await (const line of createInterface({ input: child.stdout })) {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    continue
  }
  if (message.id === 1) {
    const supported = message.error?.data?.supported
    if (
      message.error?.code !== UNSUPPORTED_VERSION ||
      !Array.isArray(supported) ||
      supported.length === 0 ||
      !supported.every((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
    ) {
      fail(
        `a server/discover naming a version no server supports was answered with ${JSON.stringify(message.error ?? message.result)}, not -32022 with data.supported`,
      )
    }
    version = supported[0]
    send({ id: 2, method: 'server/discover', params: { _meta: meta(version) } })
  } else if (message.error) fail(`${waiting} was refused: ${JSON.stringify(message.error)}`)
  else if (message.id === 2) {
    waiting = 'tools/list'
    send({ id: 3, method: 'tools/list', params: { _meta: meta(version) } })
  } else if (message.id === 3) {
    const tools = message.result?.tools
    if (!Array.isArray(tools) || tools.length === 0) fail('tools/list answered with no tool')
    clearTimeout(timer)
    console.log(
      `mcp-probe: ${tools.length} tool${tools.length === 1 ? '' : 's'} listed (${tools
        .slice(0, 3)
        .map((x) => x.name)
        .join(', ')}${tools.length > 3 ? ', ...' : ''})`,
    )
    child.removeAllListeners('exit')
    child.kill()
    process.exit(0)
  }
}
